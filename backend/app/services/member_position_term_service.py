"""The dated position history (``member_position_terms``): reads, and the
earlier positions an officer or the historian writes by hand.

Terms for positions held now are not written here: a session hook in
``app/models/member_position_term`` keeps them in step with ``user_positions``
on every path. What is here only ever touches closed terms.
"""

from datetime import date, datetime, time, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import (
    POSITION_KIND_COMMITTEE,
    POSITION_KIND_OFFICE,
    RANK_MIRRORING_POSITION_SLUGS,
)
from app.models.history import DatePrecision
from app.models.member_position_term import MemberPositionTerm
from app.models.user import Position, User
from app.utils.org_timezone import (
    local_date,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.partial_dates import ends_before_it_starts, first_day, last_day

# What the profile lists as a past position: offices and committee seats. The
# baseline Member position is a system position and so is left out, as the
# profile's current list leaves it out (owner decision 2026-11-01).
_LISTED_KINDS = (POSITION_KIND_OFFICE, POSITION_KIND_COMMITTEE)

# A system position that repeats a rank is not listed: the rank says it.
_MIRRORS_A_RANK = and_(
    Position.is_system.is_(True),
    Position.slug.in_(sorted(RANK_MIRRORING_POSITION_SLUGS)),
)


async def past_positions_for(
    db: AsyncSession, user_id: str, organization_id: str
) -> list[dict[str, Any]]:
    """The member's closed terms, newest first, for the profile."""
    history = await position_history_for(db, user_id, organization_id)
    return [entry for entry in history if entry["ended_on"] is not None]


async def position_history_for(
    db: AsyncSession, user_id: str, organization_id: str, *, for_update: bool = False
) -> list[dict[str, Any]]:
    """Every office and committee term, newest first; one still held has no
    end.

    ``for_update`` is for a caller that stores what it reads here and already
    holds the member's row: a plain read answers from before the wait for that
    row, and so returns a term deleted or corrected in the meantime.

    A rank-mirroring system position is left out for the reason the profile
    leaves it out of the current list (``withoutRankMirrors``): the rank
    already says it. A deleted position cannot be one, since system positions
    cannot be deleted.
    """
    kind = func.coalesce(Position.kind, MemberPositionTerm.position_kind)
    query = (
        select(
            MemberPositionTerm,
            func.coalesce(Position.name, MemberPositionTerm.position_name),
            kind,
        )
        .select_from(MemberPositionTerm)
        .outerjoin(Position, Position.id == MemberPositionTerm.position_id)
        .where(
            MemberPositionTerm.user_id == str(user_id),
            MemberPositionTerm.organization_id == str(organization_id),
            kind.in_(_LISTED_KINDS),
            # MariaDB drops the row of a deleted position from the outer join
            # on the second test alone, because the columns it reads are NOT
            # NULL in the table.
            or_(Position.id.is_(None), not_(_MIRRORS_A_RANK)),
        )
        .order_by(
            MemberPositionTerm.ended_at.is_not(None),
            MemberPositionTerm.ended_at.desc(),
            MemberPositionTerm.started_at.desc(),
        )
    )
    if for_update:
        query = query.with_for_update(of=MemberPositionTerm).execution_options(
            populate_existing=True
        )
    listed = (await db.execute(query)).all()
    if not listed:
        return []
    tz = await resolve_scheduling_timezone(db, organization_id)
    return [
        {
            "id": term.id,
            "position_id": term.position_id,
            "name": name,
            "kind": kind_value,
            "started_on": local_date(term.started_at, tz),
            "started_precision": term.started_precision,
            "started_circa": term.started_circa,
            "ended_on": local_date(term.ended_at, tz) if term.ended_at else None,
            "ended_precision": term.ended_precision,
            "ended_circa": term.ended_circa,
        }
        for term, name, kind_value in listed
    ]


class MemberPastPositionService:
    """Adds, corrects and removes a member's earlier positions.

    Nothing commits here. Callers pass a member they have already resolved in
    the organization and locked, which is what keeps a double-submitted form
    from writing the same term twice.
    """

    def __init__(self, db: AsyncSession):
        self.db = db

    async def options(self, organization_id: str) -> list[Position]:
        """The department's offices and committees, for the form to offer."""
        result = await self.db.execute(
            select(Position)
            .where(
                Position.organization_id == str(organization_id),
                Position.kind.in_(_LISTED_KINDS),
                not_(_MIRRORS_A_RANK),
            )
            .order_by(Position.name)
        )
        return list(result.scalars().all())

    async def add(
        self, member: User, values: dict[str, Any], actor_id: str
    ) -> MemberPositionTerm:
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        term = MemberPositionTerm(
            organization_id=member.organization_id,
            user_id=member.id,
            assigned_by=actor_id,
            ended_by=actor_id,
        )
        await self._apply(term, member, values, tz)
        self.db.add(term)
        await self.db.flush()
        return term

    async def update(
        self, member: User, term_id: str, values: dict[str, Any]
    ) -> Optional[MemberPositionTerm]:
        term = await self._closed_term(member, term_id)
        if term is None:
            return None
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        await self._apply(term, member, values, tz)
        await self.db.flush()
        return term

    async def remove(self, member: User, term_id: str) -> Optional[MemberPositionTerm]:
        term = await self._closed_term(member, term_id)
        if term is not None:
            await self.db.delete(term)
            await self.db.flush()
        return term

    async def _closed_term(
        self, member: User, term_id: str
    ) -> Optional[MemberPositionTerm]:
        term: Optional[MemberPositionTerm] = await self.db.scalar(
            select(MemberPositionTerm)
            .where(
                MemberPositionTerm.id == str(term_id),
                MemberPositionTerm.user_id == str(member.id),
                MemberPositionTerm.organization_id == str(member.organization_id),
                MemberPositionTerm.ended_at.is_not(None),
            )
            .with_for_update()
        )
        return term

    async def _apply(
        self,
        term: MemberPositionTerm,
        member: User,
        values: dict[str, Any],
        tz: ZoneInfo,
    ) -> None:
        position_id, name, kind = await self._position(term, member, values)
        started: date = values["started_on"]
        started_precision: DatePrecision = values["started_precision"]
        ended: date = values["ended_on"]
        ended_precision: DatePrecision = values["ended_precision"]
        if ends_before_it_starts(started, started_precision, ended, ended_precision):
            raise ValueError("A position cannot end before it began")
        today = today_in(tz)
        if first_day(started, started_precision) > today:
            raise ValueError("The start date cannot be in the future")
        if first_day(ended, ended_precision) > today:
            raise ValueError(
                "The end date cannot be in the future. An office held now is "
                "assigned to the member instead"
            )

        started_at = self._instant(
            first_day(started, started_precision), term.started_at, tz
        )
        ended_at = self._instant(last_day(ended, ended_precision), term.ended_at, tz)
        # A recorded time of day is kept on a side the form did not change, so
        # moving the other side onto that day can put them out of order. The
        # recorded one stands and the typed one, which has no time, meets it.
        if ended_at < started_at:
            if started_at == term.started_at:
                ended_at = started_at
            else:
                started_at = ended_at

        await self._refuse_a_repeat(
            term, member, position_id, name, started_at, ended_at
        )
        term.position_id = position_id
        term.position_name = name
        term.position_kind = kind
        term.started_at = started_at
        term.started_precision = started_precision
        term.started_circa = values["started_circa"]
        term.ended_at = ended_at
        term.ended_precision = ended_precision
        term.ended_circa = values["ended_circa"]

    @staticmethod
    def _instant(day: date, stored: Optional[datetime], tz: ZoneInfo) -> datetime:
        """The moment to store for ``day``; the recorded one if it is that day."""
        if stored is not None and local_date(stored, tz) == day:
            return stored if stored.tzinfo else stored.replace(tzinfo=timezone.utc)
        return MemberPastPositionService._midday(day, tz)

    @staticmethod
    def _midday(day: date, tz: ZoneInfo) -> datetime:
        """A moment in the middle of ``day``, where no time is known.

        The day an office ended is a day it was held, and a review starting
        that day looks for terms ending after its midnight. Noon UTC is on
        ``day`` from twelve hours behind UTC to almost twelve ahead, so the
        date survives a department correcting its time zone; the zones beyond
        that use their own noon.
        """
        noon = datetime.combine(day, time(12), timezone.utc)
        if local_date(noon, tz) == day:
            return noon
        return datetime.combine(day, time(12), tz).astimezone(timezone.utc)

    async def _position(
        self, term: MemberPositionTerm, member: User, values: dict[str, Any]
    ) -> tuple[Optional[str], str, str]:
        """The position the term is for: one on the department's list, or a
        title it no longer has, kept as the text that was typed."""
        if values.get("position_id"):
            position = await self.db.scalar(
                select(Position).where(
                    Position.id == str(values["position_id"]),
                    Position.organization_id == str(member.organization_id),
                    Position.kind.in_(_LISTED_KINDS),
                    not_(_MIRRORS_A_RANK),
                )
            )
            if position is None:
                raise ValueError("Choose an office or committee from the list")
            return str(position.id), position.name, position.kind
        return None, values["name"], values["kind"]

    async def _refuse_a_repeat(
        self,
        term: MemberPositionTerm,
        member: User,
        position_id: Optional[str],
        name: str,
        started_at: datetime,
        ended_at: datetime,
    ) -> None:
        same_position = (
            MemberPositionTerm.position_id == position_id
            if position_id
            else and_(
                MemberPositionTerm.position_id.is_(None),
                MemberPositionTerm.position_name == name,
            )
        )
        query = (
            select(MemberPositionTerm.id)
            .where(
                MemberPositionTerm.user_id == str(member.id),
                MemberPositionTerm.organization_id == str(member.organization_id),
                same_position,
                MemberPositionTerm.started_at == started_at,
                MemberPositionTerm.ended_at == ended_at,
            )
            .limit(1)
            .with_for_update()
        )
        if term.id:
            query = query.where(MemberPositionTerm.id != term.id)
        if await self.db.scalar(query):
            raise ValueError(f"{name} is already listed with these dates")
