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
        waiting = await db.scalar(
            select(func.count())
            .select_from(ShiftWaitlistEntry)
            .where(
                ShiftWaitlistEntry.shift_id == str(shift.id),
                ShiftWaitlistEntry.organization_id == organization_id,
            )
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
    """Take a member out of line. False when they were not in it."""
    mine = (
        ShiftWaitlistEntry.shift_id == str(shift_id),
        ShiftWaitlistEntry.organization_id == str(user.organization_id),
        ShiftWaitlistEntry.user_id == str(user.id),
    )
    waiting = await db.scalar(select(ShiftWaitlistEntry.id).where(*mine))
    await db.execute(delete(ShiftWaitlistEntry).where(*mine))
    await db.commit()
    return waiting is not None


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
) -> list[tuple[str, str, str]]:
    """``(entry id, user id, role)`` for everyone in line, in order.

    Plain values, not rows: seating a member commits, and the list is read
    again afterwards.
    """
    rows = await db.execute(
        select(
            ShiftWaitlistEntry.id,
            ShiftWaitlistEntry.user_id,
            ShiftWaitlistEntry.outreach_role,
        )
        .where(
            ShiftWaitlistEntry.shift_id == str(shift_id),
            ShiftWaitlistEntry.organization_id == str(organization_id),
        )
        .order_by(ShiftWaitlistEntry.created_at, ShiftWaitlistEntry.id)
    )
    return [(str(r[0]), str(r[1]), str(r[2])) for r in rows.all()]


async def promote_waitlist(
    service: "SchedulingService", shift_id: str, organization_id: str
) -> int:
    """Seat waiting members in any seats that have freed. Returns how many.

    Called after every committed seat change on a signup sheet. Each member is
    seated through the same checks their own signup would pass (the role's
    seats under the sheet's lock, the signup window, eligibility), so a place
    in line is never a way round a rule. A member who cannot be seated keeps
    their place and the next one is tried; a seat nobody in line can take is
    left open on the sheet.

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
        entry_id, user_id, wanted_role = candidate
        tried.add(entry_id)

        shift = await service.get_shift_by_id(shift_id, organization_id)
        if shift is None or not shift.is_outreach:
            break
        try:
            role = await resolve_outreach_signup_role(
                db, shift, wanted_role, organization_id
            )
        except ValueError:
            # The role is still full, or the sheet no longer asks for it.
            # Commit, not rollback: nothing was written, and a rollback would
            # expire rows the request that freed the seat is still holding.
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
            # eligible). They keep their place; the next in line is tried.
            await db.commit()
            continue
        await db.execute(
            delete(ShiftWaitlistEntry).where(ShiftWaitlistEntry.id == entry_id)
        )
        await db.commit()
        promoted += 1
    return promoted
