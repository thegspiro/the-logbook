"""What an operational rank grants, read from its stored mirror position.

A member already loaded carries the answer (``member_rank_permissions`` in
app/core/permissions.py). These are for a rank considered on its own: one about
to be assigned, or the ladder as a list.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import (
    RANK_MIRRORING_POSITION_SLUGS,
    get_rank_default_permissions,
)
from app.models.user import Position


async def stored_rank_permissions(
    db: AsyncSession, organization_id: str, *, locked: bool = False
) -> dict[str, list[str] | None]:
    """Each mirrored rank's stored permission list, keyed by lowercase code.

    ``locked`` makes it a locking read, for a decision that must see what
    another request has just committed.
    """
    query = select(Position.slug, Position.permissions).where(
        Position.organization_id == str(organization_id),
        Position.is_system.is_(True),
        Position.slug.in_(RANK_MIRRORING_POSITION_SLUGS),
    )
    if locked:
        query = query.with_for_update(read=True)
    return {
        slug.lower(): permissions
        for slug, permissions in (await db.execute(query)).all()
    }


async def rank_permissions_for(
    db: AsyncSession, organization_id: str, rank: str | None
) -> list[str]:
    """What *rank* grants in this organization, for a rank nobody holds yet.

    The same answer ``member_rank_permissions`` gives for a loaded member: the
    stored mirror position's list, or the registry's defaults without one.
    """
    if not rank:
        return []
    # A department can name its own rank after an office ("Safety Officer").
    # That office's position is not the rank's mirror.
    if str(rank).lower() not in RANK_MIRRORING_POSITION_SLUGS:
        return get_rank_default_permissions(str(rank))
    row = (
        await db.execute(
            select(Position.permissions).where(
                Position.organization_id == str(organization_id),
                Position.slug == str(rank),
                Position.is_system.is_(True),
            )
        )
    ).first()
    if row is not None and isinstance(row[0], list):
        return row[0]
    return get_rank_default_permissions(str(rank))
