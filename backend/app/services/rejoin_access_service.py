"""What a returning member's account may do.

A member who left keeps the rank and positions they held, and coming back into
service would put every one of those permissions back in force. So a member
manager could hand out access they do not have themselves by bringing back a
former chief.

Owner decision, 2026-12-21: the member manager may still bring them back, as a
regular member. Where the old rank and positions reach beyond the officer's own
permissions, both are removed and only the base Member position is kept;
somebody who holds that access gives it back. An officer whose permissions
already cover the member returns them as they were.
"""

from dataclasses import dataclass
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import collect_user_permissions, retained_user_permissions
from app.core.constants import ROLE_MEMBER
from app.core.permissions import permission_matches
from app.models.member_position_term import note_position_actor
from app.models.user import Position, User


@dataclass(frozen=True)
class RemovedAccess:
    rank: Optional[str]
    positions: list[str]


def exceeds(member: User, officer: User) -> bool:
    """Whether the member's rank and positions grant what the officer lacks."""
    held = collect_user_permissions(officer)
    return any(
        not permission_matches(permission, held)
        for permission in retained_user_permissions(member)
    )


async def return_within_ceiling(
    db: AsyncSession, member: User, officer: User
) -> Optional[RemovedAccess]:
    """Remove a returning member's rank and positions if they exceed the
    officer's own permissions. None when nothing had to go.

    The caller holds the member row's lock, has ``member.positions`` loaded,
    and commits this with the status change. After committing it settles the
    seats the removed positions held at private meetings.

    Raises PermissionError where even the base position grants more than the
    officer has: there is no lesser way to bring the member back.
    """
    if not exceeds(member, officer):
        return None
    base = await db.scalar(
        select(Position).where(
            Position.organization_id == str(member.organization_id),
            Position.slug == ROLE_MEMBER,
        )
    )
    removed = RemovedAccess(
        rank=member.rank,
        positions=sorted(p.name for p in member.positions if p.slug != ROLE_MEMBER),
    )
    note_position_actor(db, officer.id)
    member.rank = None
    member.positions = [base] if base is not None else []
    if exceeds(member, officer):
        raise PermissionError(
            "You cannot bring back this member: the department's Member position "
            "has privileges beyond your own."
        )
    await db.flush()
    return removed
