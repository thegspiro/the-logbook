"""The waiting list on a full volunteer signup sheet (owner decision, 2026-12-12).

A member who finds a role's seats all taken can wait for one. When a seat in
that role frees, by any path, the member who has waited longest is seated in
it as though they had just signed up, and told. Nobody has to watch the sheet.

Only a signup sheet (``Shift.is_outreach``) has a waiting list; a duty shift
does not. A member waits for one role on a sheet, and holds no seat while
waiting.
"""

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any
from uuid import UUID

from loguru import logger
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.error_codes import CodedValueError
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftWaitlistEntry,
)
from app.models.user import Organization, User
from app.services.event_request_service import (
    OUTREACH_SEAT_POSITION,
    _released_seat_statuses,
    get_outreach_roles,
    resolve_outreach_signup_role,
    resolve_outreach_waitlist_role,
)
from app.utils.db_retry import DEADLOCK_ATTEMPTS
from app.utils.outreach_roles import role_label

if TYPE_CHECKING:
    from app.services.scheduling_service import SchedulingService

#: How many members may wait on one sheet. A sheet holds at most 50 seats; a
#: line longer than the sheet itself is not one anybody reaches the front of.
MAX_SHEET_WAITLIST = 50


def _live_seat(shift_id: str, organization_id: str) -> Any:
    """The user ids holding a live seat on one sheet, as a subquery."""
    return select(ShiftAssignment.user_id).where(
        ShiftAssignment.shift_id == str(shift_id),
        ShiftAssignment.organization_id == str(organization_id),
        ShiftAssignment.assignment_status.notin_(_released_seat_statuses()),
    )


async def join_waitlist(
    service: "SchedulingService",
    shift: Shift,
    user: User,
    requested_role: str | None,
) -> ShiftWaitlistEntry:
    """Put a member in line for a role whose seats are all taken.

    Raises ``ValueError`` with a message for the member. The caller commits
    nothing: this commits on success and releases its locks on refusal.
    """
    from app.services.scheduling_service import SignupActor

    db = service.db
    organization_id = str(user.organization_id)
    if not shift.is_outreach:
        raise ValueError("Only a volunteer signup sheet has a waiting list.")
    # The same window a signup is held to: a member cannot wait for a seat
    # they would no longer be allowed to take.
    closed = await service.signup_closed_reason(
        shift, organization_id, SignupActor.MEMBER
    )
    if closed:
        raise ValueError(closed)
    try:
        role = await resolve_outreach_waitlist_role(
            db, shift, requested_role, organization_id
        )
        seated = await db.scalar(
            _live_seat(str(shift.id), organization_id).where(
                ShiftAssignment.user_id == str(user.id)
            )
        )
        if seated:
            raise ValueError("You already have a seat on this signup sheet.")
        # What seating them would check about the member and the shift (time
        # off, an overlapping shift, the shift having passed), so nobody is
        # told they are in line for a seat they could not be given. The seat
        # checks, and all of this again, run when a seat frees.
        blocked = await service._validate_assignment_candidate(
            organization_id=organization_id,
            shift=shift,
            user_id=str(user.id),
            position=OUTREACH_SEAT_POSITION,
            require_mutable=True,
            reject_past=True,
            window_checked=True,
            allow_on_leave=True,
            availability_only=True,
        )
        if blocked:
            raise ValueError(blocked)
        # Read under the sheet's lock, so two taps cannot both pass it; the
        # unique constraint below is the backstop, not the rule.
        already = await db.scalar(
            select(ShiftWaitlistEntry.id).where(
                ShiftWaitlistEntry.shift_id == str(shift.id),
                ShiftWaitlistEntry.organization_id == organization_id,
                ShiftWaitlistEntry.user_id == str(user.id),
            )
        )
        if already:
            raise ValueError(
                "You are already on the waiting list for this signup sheet."
            )
        # A locking read: the sheet's owner row is already held, but under
        # REPEATABLE READ a plain count answers from this transaction's
        # snapshot, so two members joining at 49 would both see 49.
        waiting = await db.scalar(
            select(func.count())
            .select_from(ShiftWaitlistEntry)
            .where(
                ShiftWaitlistEntry.shift_id == str(shift.id),
                ShiftWaitlistEntry.organization_id == organization_id,
            )
            .with_for_update()
        )
        if (waiting or 0) >= MAX_SHEET_WAITLIST:
            raise ValueError("The waiting list for this signup sheet is full.")
        entry = ShiftWaitlistEntry(
            organization_id=organization_id,
            shift_id=str(shift.id),
            user_id=str(user.id),
            outreach_role=role,
        )
        db.add(entry)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise ValueError("You are already on the waiting list for this signup sheet.")
    except ValueError:
        # Nothing was written; this only lets go of the sheet's lock. Commit,
        # not rollback, which would expire the caller's rows for no reason.
        await db.commit()
        raise
    return entry


async def leave_waitlist(db: AsyncSession, shift_id: str, user: User) -> bool:
    """Take a member out of line. False when they were not in it.

    Answered from the delete itself, not from a read before it: seating a
    member removes their row in the transaction that seats them, so a leave
    that arrives during it waits on the row and then finds nothing to remove,
    and says so instead of reporting a place given up that had become a seat.
    """
    result = await db.execute(
        delete(ShiftWaitlistEntry).where(
            ShiftWaitlistEntry.shift_id == str(shift_id),
            ShiftWaitlistEntry.organization_id == str(user.organization_id),
            ShiftWaitlistEntry.user_id == str(user.id),
        )
    )
    await db.commit()
    return bool(getattr(result, "rowcount", 0))


async def waitlist_board(
    db: AsyncSession,
    shift_id: str,
    organization_id: str,
    org: Organization | None,
    user_id: str,
) -> list[dict[str, Any]]:
    """Who is waiting on a sheet, first in line first, for the seat board."""
    rows = await db.execute(
        select(ShiftWaitlistEntry, User)
        .join(User, User.id == ShiftWaitlistEntry.user_id)
        .where(
            ShiftWaitlistEntry.shift_id == str(shift_id),
            ShiftWaitlistEntry.organization_id == str(organization_id),
        )
        .order_by(ShiftWaitlistEntry.created_at, ShiftWaitlistEntry.id)
    )
    labels = get_outreach_roles(org)
    return [
        {
            "role": entry.outreach_role,
            "label": role_label(labels, entry.outreach_role),
            "member_name": member.display_name,
            "is_me": str(entry.user_id) == str(user_id),
        }
        for entry, member in rows.all()
    ]


async def _waiting(
    db: AsyncSession, shift_id: str, organization_id: str
) -> list[tuple[str, str, str, datetime]]:
    """``(entry id, user id, role, joined at)`` for everyone in line, in order.

    Plain values, not rows: seating a member commits, and the list is read
    again afterwards.
    """
    rows = await db.execute(
        select(
            ShiftWaitlistEntry.id,
            ShiftWaitlistEntry.user_id,
            ShiftWaitlistEntry.outreach_role,
            ShiftWaitlistEntry.created_at,
        )
        .where(
            ShiftWaitlistEntry.shift_id == str(shift_id),
            ShiftWaitlistEntry.organization_id == str(organization_id),
        )
        .order_by(ShiftWaitlistEntry.created_at, ShiftWaitlistEntry.id)
    )
    return [(str(r[0]), str(r[1]), str(r[2]), r[3]) for r in rows.all()]


async def waitable_roles(
    service: "SchedulingService",
    shift: Shift | None,
    state: dict[str, Any],
    waitlist: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """The roles a member could join the waiting list for right now.

    What ``join_waitlist`` would accept, for the board to offer and nothing
    else (pitfall #29): none once member signups have closed, otherwise each
    role the sheet asks for whose seats are taken or that members already
    wait for.
    """
    from app.services.scheduling_service import SignupActor

    if shift is None or await service.signup_closed_reason(
        shift, str(shift.organization_id), SignupActor.MEMBER
    ):
        return []
    waited_for = {entry["role"] for entry in waitlist}
    return [
        {"role": role["role"], "label": role["label"]}
        for role in state["roles"]
        if role["total"] > 0 and (role["remaining"] == 0 or role["role"] in waited_for)
    ]


async def promote_waitlist(
    service: "SchedulingService", shift_id: str, organization_id: str
) -> int:
    """Seat waiting members in any seats that have freed. Returns how many.

    Called after every committed seat change on a signup sheet. Each member is
    seated through the same checks their own signup would pass (the role's
    seats under the sheet's lock, the signup window, eligibility), so a place
    in line is never a way round a rule. A member who cannot be seated keeps
    their place and the next one is tried; a seat nobody in line can take
    stays open until one of them can, a member who can joins the line, or an
    officer assigns somebody. Losing a deadlock says nothing about the member,
    so the same member is tried again; if that keeps happening the seat waits
    for the next change on the sheet rather than going to somebody behind them.

    The member's row leaves the line in the transaction that seats them. A
    member who left a moment earlier is therefore not seated (their row is
    gone when it is taken), and one who leaves a moment later is told they
    were not in line, because by then they hold a seat.

    A sheet nobody waits on costs one read.
    """
    db = service.db
    shift_id, organization_id = str(shift_id), str(organization_id)
    if not await _waiting(db, shift_id, organization_id):
        return 0

    # A member seated some other way (an officer assigned them, or they took
    # an open seat in another role) is no longer waiting.
    await db.execute(
        delete(ShiftWaitlistEntry).where(
            ShiftWaitlistEntry.shift_id == shift_id,
            ShiftWaitlistEntry.organization_id == organization_id,
            ShiftWaitlistEntry.user_id.in_(_live_seat(shift_id, organization_id)),
        )
    )
    await db.commit()

    promoted = 0
    tried: set[str] = set()
    deadlocks = 0
    while promoted < MAX_SHEET_WAITLIST:
        candidate = next(
            (
                row
                for row in await _waiting(db, shift_id, organization_id)
                if row[0] not in tried
            ),
            None,
        )
        if candidate is None:
            break
        entry_id, user_id, wanted_role, joined_at = candidate
        tried.add(entry_id)

        shift = await service.get_shift_by_id(shift_id, organization_id)
        if shift is None or not shift.is_outreach:
            break
        try:
            role = await resolve_outreach_signup_role(
                db, shift, wanted_role, organization_id, ahead_of_waitlist=True
            )
        except ValueError:
            # The role is still full, or the sheet no longer asks for it.
            # Commit, not rollback: nothing was written, and a rollback would
            # expire rows the request that freed the seat is still holding.
            await db.commit()
            continue
        # Taken out of line here, uncommitted, so the seat and the place are
        # exchanged in one transaction (create_assignment commits both).
        taken = await db.execute(
            delete(ShiftWaitlistEntry).where(
                ShiftWaitlistEntry.id == entry_id,
                ShiftWaitlistEntry.organization_id == organization_id,
            )
        )
        if not getattr(taken, "rowcount", 0):
            # They left the line after it was read.
            await db.commit()
            continue
        try:
            assignment, _error = await service.create_assignment(
                organization_id,
                UUID(shift_id),
                {
                    "user_id": user_id,
                    "position": OUTREACH_SEAT_POSITION,
                    "outreach_role": role,
                    # Their place in line was their commitment, as a tap on
                    # "Sign myself up" is.
                    "assignment_status": AssignmentStatus.CONFIRMED,
                    "confirmed_at": datetime.now(timezone.utc),
                },
                user_id,
                self_signup=True,
                allow_on_leave=True,
                from_waitlist=True,
            )
        except CodedValueError:
            assignment = None
        if assignment is None:
            # Not seatable now (the window closed, or they are no longer
            # eligible). They keep their place, where they stood: the row is
            # put back as it was unless the refusal already rolled its
            # removal back. The next in line is tried.
            still_there = await db.scalar(
                select(ShiftWaitlistEntry.id).where(
                    ShiftWaitlistEntry.id == entry_id,
                    ShiftWaitlistEntry.organization_id == organization_id,
                )
            )
            if still_there is None:
                db.add(
                    ShiftWaitlistEntry(
                        id=entry_id,
                        organization_id=organization_id,
                        shift_id=shift_id,
                        user_id=user_id,
                        outreach_role=wanted_role,
                        created_at=joined_at,
                    )
                )
            await db.commit()
            if service.last_assignment_deadlocked is True:
                deadlocks += 1
                if deadlocks >= DEADLOCK_ATTEMPTS:
                    logger.warning(
                        "Gave up seating the waiting list on shift {} after {} "
                        "deadlocks; the seat stays open",
                        shift_id,
                        deadlocks,
                    )
                    break
                tried.discard(entry_id)
            continue
        promoted += 1
        deadlocks = 0
    return promoted
