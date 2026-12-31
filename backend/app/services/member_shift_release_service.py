"""
Take a member who can no longer work off the shifts they have not worked yet.

Deactivating (soft-deleting), archiving, or moving a member into any status
outside ``ACTIVE_ACCOUNT_STATUSES`` used to leave every future seat they held
on the roster, and their standing claims kept seating them on each shift the
department generated afterwards. A duty officer then counted on somebody who
could not even sign in.

One function, called from all three paths, so they cannot drift:

* standing claims are ended first, so a shift created while the release runs
  cannot re-seat the member behind it;
* each assignment on a shift whose start is still ahead goes through
  ``SchedulingService.delete_assignment`` — the same path the roster's
  "remove" uses — so swaps offering the seat are withdrawn and the officers
  are told the seat is open, exactly as when an officer removes someone;
* a shift that names them as its officer without a seat stops naming them.

Shifts already started or finished are untouched: they are history, and an
in-progress shift is being worked. "Started" is the shift's own ``start_time``
(stored UTC) against the current UTC instant — not its date, which would
release a night shift that began an hour ago.

Reinstating the member does not put anything back; the officer re-rosters.
"""

from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Awaitable, Callable, Dict, List, NamedTuple, Optional, Sequence
from uuid import UUID

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.training import (
    Shift,
    ShiftAssignment,
    ShiftStatus,
    StandingShiftClaim,
)
from app.models.user import Organization, User, UserStatus
from app.services.scheduling_service import SchedulingService
from app.services.standing_shift_service import StandingShiftService
from app.services.suspension_policy import SuspensionPolicy
from app.utils.volunteer_setup import as_utc


@dataclass
class ShiftReleaseSummary:
    """What :func:`release_future_shift_commitments` did."""

    assignments_released: int = 0
    standing_claims_ended: int = 0
    released_days: List[date] = field(default_factory=list)


class _Seat(NamedTuple):
    """A seat's own facts, read before a release commits and expires the
    rows they came from."""

    assignment_id: str
    user_id: str
    shift_id: str


async def _future_seats(
    db: AsyncSession,
    organization_id: str,
    user_ids: Sequence[str],
    cutoff: datetime,
    *,
    outreach_only: bool = False,
    crew_only: bool = False,
    keep_training_seats: bool = False,
) -> List[_Seat]:
    """Seats on shifts that have not started, narrowed as
    ``release_future_shift_commitments`` describes."""
    rows = await db.execute(
        select(
            ShiftAssignment.id,
            ShiftAssignment.position,
            ShiftAssignment.user_id,
            Shift,
        )
        .join(Shift, Shift.id == ShiftAssignment.shift_id)
        .where(
            ShiftAssignment.user_id.in_(user_ids),
            ShiftAssignment.organization_id == organization_id,
            Shift.organization_id == organization_id,
            Shift.start_time > cutoff,
            *((Shift.is_outreach.is_(True),) if outreach_only else ()),
            *((Shift.is_outreach.is_(False),) if crew_only else ()),
            ShiftAssignment.assignment_status.notin_(
                SchedulingService.INACTIVE_ASSIGNMENT_STATUSES
            ),
        )
        .order_by(Shift.shift_date, Shift.start_time)
    )
    return [
        _Seat(
            str(assignment_id),
            str(user_id),
            str(shift.id),
        )
        for assignment_id, position, user_id, shift in rows.all()
        if not (
            keep_training_seats
            and SchedulingService.training_seat_on_shift(shift, position) is not None
        )
    ]


class _OfficerPost(NamedTuple):
    """A shift that names a member its officer, and whether they also hold a
    seat on it. A shift with no officer seat names its officer without one."""

    shift_id: str
    user_id: str
    seated: bool


async def _future_officer_posts(
    db: AsyncSession,
    organization_id: str,
    user_ids: Sequence[str],
    cutoff: datetime,
    *,
    outreach_only: bool = False,
    crew_only: bool = False,
) -> List[_OfficerPost]:
    """Shifts not yet started that name one of these members officer."""
    seated = (
        select(ShiftAssignment.id)
        .where(
            ShiftAssignment.shift_id == Shift.id,
            ShiftAssignment.user_id == Shift.shift_officer_id,
            ShiftAssignment.assignment_status.notin_(
                SchedulingService.INACTIVE_ASSIGNMENT_STATUSES
            ),
        )
        .exists()
    )
    rows = await db.execute(
        select(Shift.id, Shift.shift_officer_id, seated)
        .where(
            Shift.organization_id == organization_id,
            Shift.shift_officer_id.in_(user_ids),
            Shift.start_time > cutoff,
            Shift.status != ShiftStatus.CANCELLED,
            *((Shift.is_outreach.is_(True),) if outreach_only else ()),
            *((Shift.is_outreach.is_(False),) if crew_only else ()),
        )
        .order_by(Shift.shift_date, Shift.start_time)
    )
    return [
        _OfficerPost(str(shift_id), str(user_id), bool(held))
        for shift_id, user_id, held in rows.all()
    ]


async def future_crew_seat_counts(
    db: AsyncSession,
    organization_id: str,
    user_ids: Sequence[str],
    *,
    keep_training_seats: bool,
) -> Dict[str, int]:
    """How many shifts each member would give up on being marked not cleared,
    counted by the queries that would release them."""
    if not user_ids:
        return {}
    ids = [str(user_id) for user_id in user_ids]
    now = datetime.now(timezone.utc)
    seats = await _future_seats(
        db,
        str(organization_id),
        ids,
        now,
        crew_only=True,
        keep_training_seats=keep_training_seats,
    )
    posts = await _future_officer_posts(
        db, str(organization_id), ids, now, crew_only=True
    )
    return dict(
        Counter(
            [seat.user_id for seat in seats]
            + [post.user_id for post in posts if not post.seated]
        )
    )


async def release_future_shift_commitments(
    db: AsyncSession,
    *,
    organization_id: str,
    user_id: str,
    reason: str,
    performed_by_id: Optional[str] = None,
    performed_by_username: Optional[str] = None,
    now: Optional[datetime] = None,
    outreach_only: bool = False,
    crew_only: bool = False,
    keep_training_seats: bool = False,
    still_forbidden: Optional[Callable[[bool], Awaitable[bool]]] = None,
) -> ShiftReleaseSummary:
    """
    End *user_id*'s standing claims and release their seats on shifts that
    have not started, then record an audit event saying how many.

    Call it after the status change has committed: the scheduling paths it
    delegates to commit as they go. *reason* names the trigger in the audit
    event (``"soft_deleted"``, ``"archived"``, ``"status_changed:retired"``).

    ``outreach_only`` releases only seats on community outreach signup sheets
    and leaves standing claims alone: a suspended member whose department
    lets them work shifts but not attend events keeps their duty shifts, and
    an outreach seat is an event RSVP too (``sync_volunteer_rsvps``).

    ``crew_only`` is for a member who is not cleared to staff: community
    outreach seats are events, which they may still attend, and standing
    claims stay, because a claim seats nobody while the member is not cleared
    and picks up again once they are. ``keep_training_seats`` leaves a recruit
    the training seats a shift lists. A crew seat marked as training is still
    a crew seat, and seating them there is refused too.

    ``still_forbidden``, given whether the commitment is an outreach seat,
    is asked again before each seat is released, with that seat's shift
    locked, and once before the standing claims, which are ended together
    without a commit between. Each release commits, which ends any lock the
    caller took, so a caller whose reason can lapse meanwhile (a settings
    save, a reinstatement) re-checks it here and the commitment is kept when
    it answers False.
    """
    organization_id = str(organization_id)
    user_id = str(user_id)
    cutoff = now or datetime.now(timezone.utc)
    summary = ShiftReleaseSummary()

    # The check takes the organization row's share lock and then the
    # member's row lock. Ask it before the claims are locked, so this takes
    # its locks in the settings sweep's order (organization, member, claims)
    # and the two cannot deadlock. The claims are ended without a commit
    # between them, so the answer holds for every claim: the locks it took
    # are still held until the one commit after the last of them.
    end_claims = (
        not outreach_only
        and not crew_only
        and (still_forbidden is None or await still_forbidden(False))
    )
    # Locking read: the claim rows are read and then ended, and the shift
    # creation reader seats members from the active ones (Pitfall #27).
    claims = (
        []
        if not end_claims
        else (
            (
                await db.execute(
                    select(StandingShiftClaim)
                    .where(
                        StandingShiftClaim.organization_id == organization_id,
                        StandingShiftClaim.user_id == user_id,
                        StandingShiftClaim.is_active.is_(True),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
    )
    standing = StandingShiftService(db)
    for claim in claims:
        # release_future stays off: the sweep below releases every future
        # seat, claim-derived or not, through the roster's own remove path.
        await standing.end_claim(claim, commit=False)
        summary.standing_claims_ended += 1
    if claims or still_forbidden is not None:
        # Also with no claims to end: the caller or the check may hold the
        # member's lock, and each seat below locks its shift before asking
        # about the member again. Moving a shift takes them in that order.
        await db.commit()

    scheduling = SchedulingService(db)
    seats = await _future_seats(
        db,
        organization_id,
        [user_id],
        cutoff,
        outreach_only=outreach_only,
        crew_only=crew_only,
        keep_training_seats=keep_training_seats,
    )
    for seat in seats:
        # The shift first, then the member the check locks: the order seating a
        # member takes the two in, so they cannot deadlock. One that started
        # while this waited for the lock keeps its crew.
        shift = await scheduling.get_shift_by_id(
            seat.shift_id, organization_id, for_update=True
        )
        if (
            shift is None
            or as_utc(shift.start_time) <= as_utc(cutoff)
            or (
                still_forbidden is not None
                and not await still_forbidden(bool(shift.is_outreach))
            )
        ):
            await db.commit()
            continue
        shift_date = shift.shift_date
        ok, error = await scheduling.delete_assignment(
            UUID(seat.assignment_id), organization_id
        )
        if ok:
            summary.assignments_released += 1
            summary.released_days.append(shift_date)
        else:
            # Most often the seat was removed by somebody else meanwhile.
            logger.warning(
                f"Could not release assignment {seat.assignment_id} for member "
                f"{user_id}: {error}"
            )

    # Removing a seat takes the officer's name off its shift, but a shift with
    # no officer seat has its officer named with no seat to remove, and being
    # named is what lets them run the crew, attendance and closeout.
    posts = await _future_officer_posts(
        db,
        organization_id,
        [user_id],
        cutoff,
        outreach_only=outreach_only,
        crew_only=crew_only,
    )
    for post in posts:
        shift = await scheduling.get_shift_by_id(
            post.shift_id, organization_id, for_update=True
        )
        # Judged as the lock finds it: a shift cancelled or started meanwhile is
        # history, and keeps its officer.
        if (
            shift is not None
            and str(shift.shift_officer_id or "") == user_id
            and shift.status != ShiftStatus.CANCELLED
            and as_utc(shift.start_time) > as_utc(cutoff)
            and (
                still_forbidden is None
                or await still_forbidden(bool(shift.is_outreach))
            )
        ):
            shift.shift_officer_id = None
            # A recruit who keeps a training seat there is still on the shift.
            if not post.seated:
                summary.assignments_released += 1
                summary.released_days.append(shift.shift_date)
        await db.commit()
    summary.released_days.sort()

    if summary.assignments_released or summary.standing_claims_ended:
        await log_audit_event(
            db=db,
            event_type="member_future_shifts_released",
            event_category="scheduling",
            severity="info",
            event_data={
                "target_user_id": user_id,
                "reason": reason,
                "outreach_only": outreach_only,
                "crew_only": crew_only,
                "assignments_released": summary.assignments_released,
                "standing_claims_ended": summary.standing_claims_ended,
                "shifts_starting_after": cutoff.isoformat(),
            },
            user_id=performed_by_id,
            username=performed_by_username,
            organization_id=organization_id,
        )

    return summary


async def _saved_policy(
    db: AsyncSession, organization_id: str, *, lock: bool
) -> SuspensionPolicy:
    statement = select(Organization.settings).where(Organization.id == organization_id)
    if lock:
        # The same share lock assignment validation takes, so a settings
        # save waits for this member's release and the next read sees it.
        statement = statement.with_for_update(read=True)
    return SuspensionPolicy.from_settings(await db.scalar(statement))


async def _still_suspended(
    db: AsyncSession, organization_id: str, user_id: str
) -> bool:
    return (
        await db.scalar(
            select(User.id)
            .where(
                User.id == user_id,
                User.organization_id == organization_id,
                User.status == UserStatus.SUSPENDED,
                User.deleted_at.is_(None),
            )
            .with_for_update()
        )
        is not None
    )


def suspension_release_check(
    db: AsyncSession, organization_id: str, user_id: str
) -> Callable[[bool], Awaitable[bool]]:
    """The ``still_forbidden`` check for releasing a suspended member's seats.

    Each release commits and so ends any lock held, and a settings save or a
    reinstatement can land between two releases. Before each one this takes
    the organization row's share lock and then the member's row lock, in the
    order the settings sweep takes them, and answers from what is saved now:
    the member is still suspended and the saved policy still forbids the
    seat.
    """
    organization_id = str(organization_id)
    user_id = str(user_id)

    async def still_forbidden(outreach: bool) -> bool:
        current = await _saved_policy(db, organization_id, lock=True)
        allowed = current.may_work_shifts and (
            current.may_attend_events or not outreach
        )
        return not allowed and await _still_suspended(db, organization_id, user_id)

    return still_forbidden


async def release_seats_the_suspension_policy_forbids(
    db: AsyncSession,
    *,
    organization_id: str,
    performed_by_id: Optional[str] = None,
    performed_by_username: Optional[str] = None,
) -> None:
    """Release future seats suspended members hold that the department's
    suspension settings, as saved, forbid.

    Run after every save of the suspension settings, not only when a switch
    goes from on to off: it decides from the policy as it now stands, so a
    save interrupted part-way is finished by the next save rather than
    stranded because nothing appears to change. With shifts off every future
    seat and standing claim goes; with shifts on and events off, only outreach
    seats, which are event RSVPs too.

    Two races are closed elsewhere and here. An assignment validated under the
    old policy takes a share lock on the organization row
    (``SchedulingService._validate_assignment_candidate``), so the settings
    update waits for it to commit and this sweep then sees its seat. A member
    reinstated while the sweep runs is skipped: each member's row is locked
    and their status read again before anything of theirs is released. The
    release commits as it goes, so a reinstatement can land part-way through
    one member's release; the outcome is then the same as the sweep finishing
    first, because reinstating never puts a released seat back.

    The policy is read from the saved settings, never from the request that
    started the sweep: a partial save carries only the switches it changed,
    and another save can land while the sweep runs. It is read again, under
    a share lock on the organization row, before each member, so a save that
    turns shifts back on mid-sweep stops it before it reaches a seat the new
    policy allows.
    """
    organization_id = str(organization_id)
    policy = await _saved_policy(db, organization_id, lock=False)
    if policy.may_work_shifts and policy.may_attend_events:
        return
    suspended_ids = (
        (
            await db.execute(
                select(User.id).where(
                    User.organization_id == organization_id,
                    User.status == UserStatus.SUSPENDED,
                    User.deleted_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )

    for user_id in suspended_ids:
        policy = await _saved_policy(db, organization_id, lock=True)
        if policy.may_work_shifts and policy.may_attend_events:
            await db.commit()
            return
        if not await _still_suspended(db, organization_id, str(user_id)):
            await db.commit()
            continue

        await release_future_shift_commitments(
            db,
            organization_id=organization_id,
            user_id=str(user_id),
            reason="suspension_settings_changed",
            performed_by_id=performed_by_id,
            performed_by_username=performed_by_username,
            outreach_only=policy.may_work_shifts,
            still_forbidden=suspension_release_check(db, organization_id, str(user_id)),
        )
        # Ends the row lock for a member who had nothing to release, which
        # the release itself would not have committed.
        await db.commit()
