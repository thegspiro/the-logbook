"""
Which positions a member holds, counting a rank that is also a position.

Chief, Captain, Firefighter and the other ranks are seeded as positions too,
and the member screens keep those out of every position picker: a rank is set
in the Rank field. So a department's Chief normally has the ``fire_chief``
*rank* and no ``fire_chief`` position row. Everything that looked for the Chief
by position alone — the waiver, leave and override decisions reserved to the
Chief, the officer notices, the Chief's name on templated letters — found
nobody.

The two are one office. The position carries the rank's own permission list
(``RANK_MIRRORING_POSITION_SLUGS``), so counting the rank as holding it grants
no access the member did not already have.
"""

from typing import Any, Iterable, Mapping, Optional

from sqlalchemy import ColumnElement, Select, and_, exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import RANK_MIRRORING_POSITION_SLUGS
from app.models.user import Position, User, user_positions
from app.services.suspension_policy import is_suspended


def held_position_slugs(
    user: Any, *, organization_id: Optional[str] = None
) -> set[str]:
    """The slugs of every position ``user`` holds, their rank's included.

    ``organization_id`` leaves out a position that belongs elsewhere; the
    caller has already checked that ``user`` is that department's member.

    ``user.positions`` must be loaded: it is lazy, and touching it unloaded on
    an AsyncSession raises MissingGreenlet.
    """
    slugs = {
        str(p.slug)
        for p in (getattr(user, "positions", None) or [])
        if getattr(p, "slug", None)
        and (organization_id is None or str(p.organization_id) == organization_id)
    }
    rank = getattr(user, "rank", None)
    if rank in RANK_MIRRORING_POSITION_SLUGS:
        slugs.add(str(rank))
    return slugs


def authority_position_slugs(
    user: Any, *, organization_id: Optional[str] = None
) -> set[str]:
    """:func:`held_position_slugs` for a decision the position carries.

    None while suspended: a suspension pauses what a position or rank lets a
    member do (``suspension_policy.authority_positions``).
    """
    if is_suspended(user):
        return set()
    return held_position_slugs(user, organization_id=organization_id)


async def rank_position_ids(db: AsyncSession, organization_id: Any) -> dict[str, str]:
    """The department's seeded position for each rank that is also one,
    ``{rank: position id}``, for :func:`held_position_ids`."""
    rows = await db.execute(
        select(Position.slug, Position.id).where(
            Position.organization_id == str(organization_id),
            Position.is_system.is_(True),
            Position.slug.in_(sorted(RANK_MIRRORING_POSITION_SLUGS)),
        )
    )
    return {str(slug): str(position_id) for slug, position_id in rows.all()}


def held_position_ids(user: Any, rank_positions: Mapping[str, str]) -> set[str]:
    """The ids of every position ``user`` holds, their rank's included.

    ``rank_positions`` comes from :func:`rank_position_ids`, once however many
    members are asked about. ``user.positions`` must be loaded.
    """
    ids = {
        str(p.id)
        for p in (getattr(user, "positions", None) or [])
        if getattr(p, "id", None)
    }
    from_rank = rank_positions.get(str(getattr(user, "rank", None) or ""))
    if from_rank:
        ids.add(from_rank)
    return ids


def position_ids_held_by(user_id: Any) -> Select[str]:
    """The same ids as a query, for ``position_id.in_(...)``."""
    return (
        select(Position.id)
        .join(
            User,
            and_(
                member_holds_position(),
                User.organization_id == Position.organization_id,
            ),
        )
        .where(User.id == str(user_id))
    )


def holds_any_position(user: Any, slugs: Iterable[str]) -> bool:
    """Whether ``user`` holds a position with any of ``slugs``."""
    return not held_position_slugs(user).isdisjoint(slugs)


def member_holds_position() -> ColumnElement[bool]:
    """The same rule in SQL: the ``User`` row holds the ``Position`` row.

    An ON clause for joining the two, in place of going through
    ``user_positions``. The caller still scopes both to the organization. One
    row per member and position, also for a member with both the rank and the
    position.
    """
    return or_(
        # Correlated by name: used inside another EXISTS, this one would
        # otherwise select from ``users`` itself and match every member.
        exists()
        .where(
            user_positions.c.user_id == User.id,
            user_positions.c.position_id == Position.id,
        )
        .correlate(User, Position),
        and_(
            # Only the seeded row: a department's own position that happens to
            # be called "firefighter" is its own office.
            Position.is_system.is_(True),
            Position.slug.in_(sorted(RANK_MIRRORING_POSITION_SLUGS)),
            User.rank == Position.slug,
        ),
    )
