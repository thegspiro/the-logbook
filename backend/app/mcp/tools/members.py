"""Roster: who the members are, by name, rank, station and position."""

from typing import Any, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.mcp.principal import McpPrincipal
from app.mcp.registry import logbook_tool
from app.mcp.tools._common import (
    clamp_limit,
    clamp_offset,
    display_name,
    iso,
    page,
    parse_uuid,
)
from app.models.user import CURRENT_MEMBER_STATUSES, User, UserStatus
from app.utils.member_names import format_legal_name
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern


def _member(user: User) -> dict:
    return {
        "id": user.id,
        # Legal name of record, as the members API reports it; ``display_name``
        # is the name the member goes by.
        "full_name": format_legal_name(user.first_name, user.last_name) or None,
        "display_name": display_name(user),
        "first_name": user.first_name,
        "last_name": user.last_name,
        "preferred_name": user.preferred_name,
        "rank": user.rank,
        "station": user.station,
        "platoon": user.platoon,
        "status": iso(user.status),
        "member_class": user.member_class,
        "member_status": user.member_status,
        "membership_type": user.membership_type,
        "hire_date": iso(user.hire_date),
        # ``compliance_exempt`` is deliberately absent: the members API leaves
        # it out of the ordinary roster as plausibly sensitive.
        "positions": sorted(
            {r.name for r in (user.roles or []) if getattr(r, "name", None)}
        ),
    }


def _sees_former_members(principal: McpPrincipal) -> bool:
    """Whether dropped, retired and archived members are listed.

    The rule `/users` applies (owner decision 2026-12-20): only for a caller
    holding ``members.manage``. A department key has no member behind it who
    could hold that, so it reads the current membership.
    """
    return principal.is_oauth and principal.member_allows(("members.manage",))


async def _get_member(
    db: AsyncSession, principal: McpPrincipal, member_id: str
) -> User:
    result = await db.execute(
        select(User)
        .where(
            User.id == str(parse_uuid(member_id, "member_id")),
            User.organization_id == principal.organization_id,
            User.deleted_at.is_(None),
        )
        .options(selectinload(User.roles))
    )
    user: User | None = result.scalar_one_or_none()
    # A former member may still read their own entry, as on their profile. The
    # refusal is the one for no such member, so it does not confirm that the
    # person was ever here.
    if user is None or (
        user.status not in CURRENT_MEMBER_STATUSES
        and not _sees_former_members(principal)
        and not (principal.is_oauth and principal.issued_by_user_id == user.id)
    ):
        raise ValueError("Member not found")
    return user


def register(server: Any) -> None:
    @logbook_tool(
        server,
        title="List members",
        permissions=("users.view", "members.view", "members.manage"),
    )
    async def list_members(
        db: AsyncSession,
        principal: McpPrincipal,
        search: Optional[str] = None,
        status: Optional[str] = None,
        member_class: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict:
        """The department roster: name, rank, station, platoon, membership
        class and status, hire date and held positions for each member.
        ``search`` matches first, preferred or last name; ``status`` is the account status
        (active, inactive, ...); ``member_class`` is operational,
        administrative or social. Members who have left (dropped, retired,
        archived) are listed only to somebody who manages the membership. No
        contact details are included."""
        limit = clamp_limit(limit)
        offset = clamp_offset(offset)
        criteria = [
            User.organization_id == principal.organization_id,
            User.deleted_at.is_(None),
        ]
        if not _sees_former_members(principal):
            criteria.append(User.status.in_(CURRENT_MEMBER_STATUSES))
        if search and search.strip():
            pattern = like_pattern(search.strip())
            criteria.append(
                or_(
                    User.first_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.preferred_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.last_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                )
            )
        if status:
            try:
                criteria.append(User.status == UserStatus(status.lower()))
            except ValueError:
                raise ValueError(
                    "status must be one of: " + ", ".join(s.value for s in UserStatus)
                )
        if member_class:
            criteria.append(User.member_class == member_class.lower())
        total = (
            await db.execute(select(func.count()).select_from(User).where(*criteria))
        ).scalar_one()
        rows = await db.execute(
            select(User)
            .where(*criteria)
            .options(selectinload(User.roles))
            .order_by(User.last_name, User.first_name, User.id)
            .offset(offset)
            .limit(limit)
        )
        users = list(rows.scalars().all())
        return page([_member(u) for u in users], total, limit, offset)

    @logbook_tool(
        server,
        title="Get member",
        permissions=("users.view", "members.view", "members.manage"),
    )
    async def get_member(
        db: AsyncSession, principal: McpPrincipal, member_id: str
    ) -> dict:
        """One member's roster entry by id: name, rank, station, platoon,
        membership class and status, hire date, positions."""
        return _member(await _get_member(db, principal, member_id))
