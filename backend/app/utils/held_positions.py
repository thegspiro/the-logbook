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

from typing import Any, Iterable

from sqlalchemy import ColumnElement, and_, exists, or_

from app.core.permissions import RANK_MIRRORING_POSITION_SLUGS
from app.models.user import Position, User, user_positions


def held_position_slugs(user: Any) -> set[str]:
    """The slugs of every position ``user`` holds, their rank's included.

    ``user.positions`` must be loaded: it is lazy, and touching it unloaded on
    an AsyncSession raises MissingGreenlet.
    """
    slugs = {
        str(p.slug)
        for p in (getattr(user, "positions", None) or [])
        if getattr(p, "slug", None)
    }
    rank = getattr(user, "rank", None)
    if rank in RANK_MIRRORING_POSITION_SLUGS:
        slugs.add(str(rank))
    return slugs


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
        exists().where(
            user_positions.c.user_id == User.id,
            user_positions.c.position_id == Position.id,
        ),
        and_(
            # Only the seeded row: a department's own position that happens to
            # be called "firefighter" is its own office.
            Position.is_system.is_(True),
            Position.slug.in_(sorted(RANK_MIRRORING_POSITION_SLUGS)),
            User.rank == Position.slug,
        ),
    )
