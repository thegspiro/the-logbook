"""Following a lapse from the first warning to an officer's decision.

The Logbook watches and proposes; an officer decides (owner decision
2026-12-27). One ``staffing_holds`` row follows one lapse:

======================  ====================================================
State                   What moved it here
======================  ====================================================
``warned``              The lapse is near, or has happened. The member is
                        emailed. Nothing stops them.
``proposed``            It has lapsed, the member was told, and the notice and
                        grace periods have both run out. Officers are emailed.
``in_effect``           An officer confirmed it
                        (``StaffingClearanceService.confirm_proposal``).
``dismissed``           An officer turned it down. Kept open while the lapse
                        lasts, so it is not proposed again tomorrow.
``ended``               It was fixed, or an officer ended it.
======================  ====================================================

**No warning, no proposal.** ``grace_ends_on`` is set only once a warning went
out or an officer recorded telling the member, so a lapse entered late, or a
member with no email address, waits however long ago the lapse was.

**Safe to run twice** (CLAUDE.md pitfall #36). ``open_key`` allows one open
row per member and cause. An email goes first and is stamped after, so a crash
between the two sends it again: a second warning is a nuisance, and one that
never went would leave the member unwarned.

**Who is watched.** Current operational members who are not on leave today.
Anyone else is passed over rather than closed: a leave of absence does not
repair a certification.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Dict, FrozenSet, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import RequirementType, TrainingRecord, TrainingRequirement
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.clearance_lapses import (
    REQUIREMENT_CAUSE,
    Lapse,
    LapseReport,
    LapseSettings,
    find_lapses,
    requirement_cause,
)
from app.services.member_retirement_service import follow_returns
from app.services.staffing_clearance_notices import (
    ToldLapse,
    send_lapse_fixed,
    send_lapse_warning,
    send_waiting_for_officer,
)
from app.services.staffing_clearance_service import (
    STILL_IN_GRACE,
    ClearanceReason,
    StaffingClearanceService,
)
from app.services.training_compliance import certification_record_matches
from app.utils.org_timezone import local_date, org_today, scheduling_timezone

OPEN_STATES = (
    HoldState.WARNED,
    HoldState.PROPOSED,
    HoldState.IN_EFFECT,
    HoldState.DISMISSED,
)
#: Open, and not yet anything an officer has decided.
UNDECIDED = (HoldState.WARNED, HoldState.PROPOSED)
CONFIRM = "members.confirm_clearance"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def last_day_of_notice(
    lapse: Lapse, told_on: date, settings: LapseSettings
) -> Optional[date]:
    """The last day before this lapse may be proposed, for a member told on
    *told_on*. None while nothing says when it will lapse, such as meeting
    attendance that is only getting close to the limit."""
    if lapse.good_through is None and not lapse.lapsed:
        return None
    grace = timedelta(days=settings.rules[lapse.kind].grace_days)
    notice = timedelta(days=settings.minimum_notice_days)
    return max((lapse.good_through or told_on) + grace, told_on + notice)


async def _watched_members(
    db: AsyncSession, org_id: str, today: date, only: Optional[str] = None
) -> List[User]:
    query = select(User).where(
        User.organization_id == org_id,
        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
        User.deleted_at.is_(None),
    )
    if only is not None:
        query = query.where(User.id == only)
    members = list((await db.scalars(query)).all())
    service = StaffingClearanceService(db)
    answers = await service.for_members(org_id, members, today)
    return [
        member
        for member in members
        if service.staffs(member)
        and ClearanceReason.ON_LEAVE not in answers[str(member.id)].reasons
    ]


async def _find(
    db: AsyncSession,
    org: Organization,
    members: Sequence[User],
    settings: LapseSettings,
    today: date,
) -> LapseReport:
    rows = await db.execute(
        select(StaffingHold.user_id, StaffingHold.cause, StaffingHold.lapses_on).where(
            StaffingHold.organization_id == str(org.id),
            StaffingHold.user_id.in_([str(member.id) for member in members]),
            StaffingHold.reason == HoldReason.OUT_OF_COMPLIANCE,
            # Not a dismissed one: the officer has already let that period go.
            StaffingHold.state.in_((*UNDECIDED, HoldState.IN_EFFECT)),
            StaffingHold.lapses_on < today,
        )
    )
    ended = {
        (str(user), cause): day for user, cause, day in rows.all() if day is not None
    }
    return await find_lapses(db, org, members, settings, today, ended_periods=ended)


@dataclass(frozen=True)
class WarnedToday:
    """What members were warned about today, for the older reminders.

    A clearance warning takes the place of the other reminder about the same
    thing on the same day, so a member never gets two emails about one card
    (owner-approved design, 2026-12-27). The replaced reminder counts as sent.
    """

    causes: FrozenSet[Tuple[str, str]] = frozenset()
    #: (member, last good day, requirement), for a sender that knows a
    #: certification by its record and not by its requirement.
    cards: Tuple[Tuple[str, date, TrainingRequirement], ...] = ()

    def covers_card(self, record: TrainingRecord) -> bool:
        """Whether today's warning was about this certification record: the
        same member and date, and one the warned requirement accepts."""
        return any(
            user_id == str(record.user_id)
            and good_through == record.expiration_date
            and certification_record_matches(requirement, record)
            for user_id, good_through, requirement in self.cards
        )

    @classmethod
    async def load(cls, db: AsyncSession, org: Organization) -> "WarnedToday":
        zone = scheduling_timezone(org)
        rows = await db.execute(
            select(
                StaffingHold.user_id,
                StaffingHold.cause,
                StaffingHold.lapses_on,
                StaffingHold.warned_at,
            ).where(
                StaffingHold.organization_id == str(org.id),
                StaffingHold.reason == HoldReason.OUT_OF_COMPLIANCE,
                StaffingHold.warned_at >= _now() - timedelta(days=2),
            )
        )
        today = org_today(org)
        warned = [
            (str(user_id), cause, lapses_on)
            for user_id, cause, lapses_on, warned_at in rows.all()
            if warned_at is not None and local_date(warned_at, zone) == today
        ]
        causes = frozenset((user_id, cause) for user_id, cause, _ in warned)
        ids = {
            cause.removeprefix(REQUIREMENT_CAUSE)
            for _, cause in causes
            if cause.startswith(REQUIREMENT_CAUSE)
        }
        if not ids:
            return cls(causes=causes)
        requirements = {
            requirement_cause(requirement.id): requirement
            for requirement in await db.scalars(
                select(TrainingRequirement).where(
                    TrainingRequirement.organization_id == str(org.id),
                    TrainingRequirement.requirement_type
                    == RequirementType.CERTIFICATION,
                    TrainingRequirement.id.in_(ids),
                )
            )
        }
        return cls(
            causes=causes,
            cards=tuple(
                (user_id, lapses_on, requirements[cause])
                for user_id, cause, lapses_on in warned
                if lapses_on is not None and cause in requirements
            ),
        )


async def confirm_refusal(
    db: AsyncSession, org: Organization, hold: StaffingHold
) -> Optional[str]:
    """Why an officer may not confirm *hold* after all, asked as they do: since
    the last daily run the member may have fixed it, or fixed enough of it that
    what is left still has time to run.

    None when the member is on leave, because then nothing here is watched.
    """
    today = org_today(org)
    settings = LapseSettings.from_settings(org.settings)
    members = await _watched_members(db, str(org.id), today, str(hold.user_id))
    if not members:
        return None
    report = await _find(db, org, members, settings, today)
    if (str(hold.user_id), hold.cause) not in report.watched:
        return (
            "Your department no longer counts this for the member, so they stay "
            "cleared. It leaves the list with the next daily check."
        )
    for lapse in report.by_member.get(str(hold.user_id), []):
        if lapse.cause == hold.cause and lapse.lapsed:
            until = _grace_ends(hold, lapse, settings, scheduling_timezone(org))
            if _new_period(hold, lapse) or (until is not None and until >= today):
                return STILL_IN_GRACE
            return None
    return (
        "The member has fixed this since it was proposed, so they stay "
        "cleared. It leaves the list with the next daily check."
    )


async def watch_lapses(db: AsyncSession, org: Organization) -> int:
    """One department's daily run. Returns how many emails went out."""
    org_id = str(org.id)
    settings = LapseSettings.from_settings(org.settings)
    today = org_today(org)
    await follow_returns(db, org)
    if not any(rule.enabled for rule in settings.rules.values()):
        # Nothing to find, but a department that has just turned the last
        # lapse off may have warnings and proposals to withdraw.
        if not await _has_undecided(db, org_id):
            return await _tell_officers(db, org_id)
    members = await _watched_members(db, org_id, today)
    if not members:
        return await _tell_officers(db, org_id)
    report = await _find(db, org, members, settings, today)
    member_ids = [str(member.id) for member in members]
    with_rows = set(
        await db.scalars(
            select(StaffingHold.user_id).where(
                StaffingHold.organization_id == org_id,
                StaffingHold.user_id.in_(member_ids),
                StaffingHold.reason == HoldReason.OUT_OF_COMPLIANCE,
                StaffingHold.state.in_(OPEN_STATES),
                StaffingHold.cause != "",
            )
        )
    )
    zone = scheduling_timezone(org)
    sent = 0
    failed = 0
    for member_id in member_ids:
        lapses = report.by_member.get(member_id, [])
        if not lapses and member_id not in with_rows:
            continue
        try:
            sent += await _follow_member(
                db, org_id, member_id, lapses, report, settings, today, zone
            )
        except Exception as exc:
            # One member's trouble must not cost everybody after them their
            # warning. The type only: the error can quote what lapsed.
            await db.rollback()
            failed += 1
            logger.error(
                "Clearance watch failed for member {}: {}",
                member_id,
                type(exc).__name__,
            )
    sent += await _tell_officers(db, org_id)
    if failed:
        # Raised at the end so the run is reported as failed, not as quiet.
        raise RuntimeError(f"Clearance watch failed for {failed} members")
    return sent


async def _has_undecided(db: AsyncSession, org_id: str) -> bool:
    found = await db.scalar(
        select(StaffingHold.id)
        .where(
            StaffingHold.organization_id == org_id,
            StaffingHold.state.in_(UNDECIDED),
        )
        .limit(1)
    )
    return found is not None


async def _follow_member(
    db: AsyncSession,
    org_id: str,
    member_id: str,
    lapses: Sequence[Lapse],
    report: LapseReport,
    settings: LapseSettings,
    today: date,
    zone: ZoneInfo,
) -> int:
    rows = await _locked_rows(db, org_id, member_id)
    found = {lapse.cause: lapse for lapse in lapses}
    fixed: List[StaffingHold] = []
    for cause, row in list(rows.items()):
        lapse = found.get(cause)
        if row.state is HoldState.IN_EFFECT:
            if (member_id, cause) in report.watched and (
                _settled(row, lapse)
                # Fixed on an earlier run, before the department chose to
                # clear members without asking.
                or (settings.automatic_return and row.fixed_at is not None)
            ):
                fixed.append(row)
        elif lapse is None or _new_period(row, lapse):
            # Repaired, no longer something the department counts, or followed
            # by a later one, which starts again with a warning of its own.
            _close(row)
            del rows[cause]
        elif row.state is not HoldState.DISMISSED:
            _advance(row, lapse, settings, today, zone)
    # Closed before a new row for the same lapse takes over its open key.
    await db.flush()
    for cause, lapse in found.items():
        if cause not in rows:
            row = StaffingHold(
                organization_id=org_id,
                user_id=member_id,
                reason=HoldReason.OUT_OF_COMPLIANCE,
                state=HoldState.WARNED,
                cause=cause,
                open_key=StaffingHold.open_key_for(
                    member_id, HoldReason.OUT_OF_COMPLIANCE, cause
                ),
                label=lapse.label,
                lapses_on=lapse.period_end,
            )
            db.add(row)
            rows[cause] = row
    await db.flush()
    if settings.automatic_return:
        for row in fixed:
            _close(row)
    fixed_ids = [str(row.id) for row in fixed]
    await db.commit()

    sent = await _warn(db, org_id, member_id, found, settings, today)
    if fixed:
        sent += await _tell_fixed(
            db, org_id, member_id, fixed_ids, settings.automatic_return
        )
    return sent


async def _locked_rows(
    db: AsyncSession, org_id: str, member_id: str
) -> Dict[str, StaffingHold]:
    """The member's open lapses, by cause. The member's row is locked first,
    as everything else that changes a hold does."""
    await db.scalar(
        select(User.id)
        .where(User.id == member_id, User.organization_id == org_id)
        .with_for_update()
    )
    rows = await db.scalars(
        select(StaffingHold)
        .where(
            StaffingHold.organization_id == org_id,
            StaffingHold.user_id == member_id,
            StaffingHold.reason == HoldReason.OUT_OF_COMPLIANCE,
            StaffingHold.state.in_(OPEN_STATES),
            # An officer's own "out of compliance" names no lapse to follow.
            StaffingHold.cause != "",
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return {row.cause: row for row in rows}


def _settled(row: StaffingHold, lapse: Optional[Lapse]) -> bool:
    """Record whether a hold's lapse is fixed; True the first time it is."""
    if lapse is not None and lapse.lapsed:
        # It lapsed again before anybody cleared the member.
        row.fixed_at = None
        row.officers_told_at = None
        return False
    if row.fixed_at is not None:
        return False
    row.fixed_at = _now()
    row.officers_told_at = None
    return True


def _new_period(row: StaffingHold, lapse: Lapse) -> bool:
    """Whether *lapse* is a later one than *row* is about, so the member has to
    be told about it before anything can come of it: they finished January's
    hours and February's are now due, or last year's were let go."""
    if lapse.period_end is None:
        # Meeting attendance: back over the limit, even if only just, after an
        # officer let the lapse go. A row that never reached one has no notice
        # on it, and letting that go is not undone the next morning.
        return (
            row.state is HoldState.DISMISSED
            and row.grace_ends_on is not None
            and not lapse.lapsed
        )
    if row.state is HoldState.DISMISSED:
        if row.lapses_on is None:
            return not lapse.lapsed
        # Even one already lapsed when it was first seen, as a card entered
        # late can be: the officer let the earlier one go, not this.
        return lapse.period_end > row.lapses_on
    return (
        row.warned_at is not None
        and row.lapses_on is not None
        and lapse.period_end > row.lapses_on
    )


def _close(row: StaffingHold) -> None:
    row.state = HoldState.ENDED
    row.open_key = None
    row.ended_at = _now()


def _grace_ends(
    row: StaffingHold, lapse: Lapse, settings: LapseSettings, zone: ZoneInfo
) -> Optional[date]:
    """The last day before *row* may be proposed, as things stand now.

    The date itself may have moved, or the department may now give longer.
    Never earlier than the member was told.
    """
    if row.grace_ends_on is None or row.warned_at is None:
        return row.grace_ends_on
    now = last_day_of_notice(lapse, local_date(row.warned_at, zone), settings)
    return max(row.grace_ends_on, now) if now else row.grace_ends_on


def _advance(
    row: StaffingHold,
    lapse: Lapse,
    settings: LapseSettings,
    today: date,
    zone: ZoneInfo,
) -> None:
    row.label = lapse.label
    if lapse.period_end is not None:
        row.lapses_on = lapse.period_end
    row.grace_ends_on = _grace_ends(row, lapse, settings, zone)
    if not lapse.lapsed and lapse.good_through is None:
        # Back above the limit, with nothing to say when it might be passed
        # again. If it is, they are told again and given their time again.
        row.grace_ends_on = None
    due = (
        lapse.lapsed
        and row.warned_at is not None
        and row.grace_ends_on is not None
        and row.grace_ends_on < today
    )
    if due and row.state is HoldState.WARNED:
        row.state = HoldState.PROPOSED
        row.officers_told_at = None
    elif not due and row.state is HoldState.PROPOSED:
        # Part of it was fixed, and what is left still has time to run.
        row.state = HoldState.WARNED
        row.officers_told_at = None


def mark_told(
    row: StaffingHold, lapse: Lapse, settings: LapseSettings, today: date
) -> None:
    """The member has been told about *row* today: start their notice."""
    row.warned_at = _now()
    row.grace_ends_on = last_day_of_notice(lapse, today, settings)


async def record_told_in_person(
    db: AsyncSession, org: Organization, hold: StaffingHold
) -> None:
    """An officer told the member themselves, which starts their notice as an
    email would. For a member with no email address. Does not commit."""
    if hold.state is not HoldState.WARNED or hold.grace_ends_on is not None:
        raise ValueError("This member has already been told.")
    today = org_today(org)
    settings = LapseSettings.from_settings(org.settings)
    members = await _watched_members(db, str(org.id), today, str(hold.user_id))
    report = await _find(db, org, members, settings, today)
    for lapse in report.by_member.get(str(hold.user_id), []):
        if lapse.cause == hold.cause:
            mark_told(hold, lapse, settings, today)
            await db.flush()
            return
    raise ValueError(
        "This no longer applies to the member, so there is nothing to tell."
    )


async def _warn(
    db: AsyncSession,
    org_id: str,
    member_id: str,
    found: Dict[str, Lapse],
    settings: LapseSettings,
    today: date,
) -> int:
    """One email for everything the member has not been told, or was told
    without a date that has since become known."""
    rows = await db.scalars(
        select(StaffingHold).where(
            StaffingHold.organization_id == org_id,
            StaffingHold.user_id == member_id,
            StaffingHold.reason == HoldReason.OUT_OF_COMPLIANCE,
            StaffingHold.state == HoldState.WARNED,
            StaffingHold.grace_ends_on.is_(None),
            StaffingHold.cause.in_(list(found)),
        )
    )
    telling: List[Tuple[str, Lapse, Optional[date]]] = []
    for row in rows:
        lapse = found[row.cause]
        until = last_day_of_notice(lapse, today, settings)
        if row.warned_at is None or until is not None:
            telling.append((row.cause, lapse, until))
    if not telling:
        return 0
    member = await db.get(User, member_id)
    if member is None or not member.email:
        return 0
    if not await send_lapse_warning(
        db,
        member,
        [
            ToldLapse(lapse.label, lapse.lapsed, lapse.good_through, until)
            for _cause, lapse, until in telling
        ],
    ):
        return 0
    held = await _locked_rows(db, org_id, member_id)
    for cause, lapse, _until in telling:
        told = held.get(cause)
        if told is not None and told.state is HoldState.WARNED:
            mark_told(told, lapse, settings, today)
    await db.commit()
    return 1


async def _tell_fixed(
    db: AsyncSession,
    org_id: str,
    member_id: str,
    fixed_ids: Sequence[str],
    ended: bool,
) -> int:
    """Tell the member what they fixed counted, and what is left.

    Officers hear about it instead when nothing is left and one of them has to
    confirm. Sent once, after ``fixed_at`` is saved: if it fails, their
    profile still says so.
    """
    member = await db.get(User, member_id)
    if member is None:
        return 0
    holds = list(
        await db.scalars(
            select(StaffingHold).where(
                StaffingHold.organization_id == org_id,
                StaffingHold.user_id == member_id,
                StaffingHold.state == HoldState.IN_EFFECT,
            )
        )
    )
    if not ended:
        holds = [hold for hold in holds if hold.fixed_at is None]
    # Otherwise one fixed earlier can remain: a lapse the department has since
    # stopped counting still waits for an officer, and so is not cleared.
    if not holds and not ended:
        return 0
    fixed = [
        label
        for label in await db.scalars(
            select(StaffingHold.label).where(
                StaffingHold.organization_id == org_id,
                StaffingHold.id.in_(fixed_ids),
            )
        )
        if label
    ]
    return int(await send_lapse_fixed(db, member, fixed, holds))


async def _tell_officers(db: AsyncSession, org_id: str) -> int:
    """Email whoever confirms clearance about proposals waiting for them, and
    about members who have fixed everything that held them.

    A member with something else still holding them is left out: they have been
    told what is left, and there is nothing yet for an officer to do.
    """
    from app.api.dependencies import duty_holders

    rows = list(
        await db.scalars(
            select(StaffingHold).where(
                StaffingHold.organization_id == org_id,
                StaffingHold.state.in_((HoldState.PROPOSED, HoldState.IN_EFFECT)),
            )
        )
    )
    holding: Dict[str, List[StaffingHold]] = defaultdict(list)
    deciding: Dict[str, List[StaffingHold]] = {}
    for row in rows:
        if row.state is HoldState.IN_EFFECT:
            holding[str(row.user_id)].append(row)
        elif row.officers_told_at is None:
            deciding.setdefault(str(row.user_id), []).append(row)
    ready = {
        user_id: held
        for user_id, held in holding.items()
        if all(row.fixed_at is not None for row in held)
        and any(row.officers_told_at is None for row in held)
    }
    if not deciding and not ready:
        return 0
    users = list(
        await db.scalars(
            select(User)
            .options(selectinload(User.positions))
            .where(
                User.organization_id == org_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
    )
    names = {str(user.id): user.display_name for user in users}
    inbox: Dict[str, Tuple[List[str], List[str]]] = {}
    for index, waiting in enumerate((deciding, ready)):
        for user_id in waiting:
            if user_id not in names:
                continue
            # Nobody confirms their own, so they are not the one to ask.
            others = [user for user in users if str(user.id) != user_id]
            for officer in duty_holders(others, CONFIRM):
                lists = inbox.setdefault(str(officer.id), ([], []))
                lists[index].append(user_id)
    # Taken now: a failed bell notice rolls back, which expires the rows.
    told_ids = [
        str(row.id)
        for waiting in (deciding, ready)
        for user_id, held in waiting.items()
        if any(user_id in lists for box in inbox.values() for lists in box)
        for row in held
    ]
    sent = 0
    for officer_id, (to_decide, to_clear) in inbox.items():
        recipient = await db.get(User, officer_id)
        if recipient is None:
            continue
        sent += await send_waiting_for_officer(
            db,
            recipient,
            sorted(names[user_id] for user_id in to_decide),
            sorted(names[user_id] for user_id in to_clear),
        )
    # Stamped whether or not the email went: an officer may have switched this
    # one off, and the bell and the list still carry it. Without the stamp
    # they would get the same bell notice every day.
    if told_ids:
        for row in await db.scalars(
            select(StaffingHold)
            .where(
                StaffingHold.organization_id == org_id,
                StaffingHold.id.in_(told_ids),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        ):
            row.officers_told_at = _now()
        await db.commit()
    return sent
