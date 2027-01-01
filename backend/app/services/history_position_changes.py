"""Changes of rank, office and committee, for the Historian to confirm.

When the department gives somebody a position or takes it away, the Historian
is told and asked for the dates to put in the archive (owner decision,
2026-12-31). The day the change was made in the application is only the first
guess: access is often handed over before the official day. Nothing reaches a
record until the Historian confirms it, and the dates they give are the
archive's own. They never change who may do what.

The changes are not stored. They are read from the dated history the
application already keeps (``member_position_terms``, ``member_rank_terms``);
``history_term_reviews`` holds which of them have been answered, so there is
no second copy to fall out of step with the first.

A Chief is a rank here, but a department may also hand out the seeded "Chief"
position that mirrors it. The two are one thing to the Historian, so terms in
either are read together under the rank.
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.mysql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.permissions import (
    POSITION_KIND_COMMITTEE,
    POSITION_KIND_OFFICE,
    RANK_MIRRORING_POSITION_SLUGS,
    position_mirrors_rank,
)
from app.core.utils import generate_uuid
from app.models.history import (
    DatePrecision,
    HistoricalMember,
    HistoricalMemberPeriodTitle,
    HistoryTermReview,
    HistoryTrackedPosition,
)
from app.models.member_position_term import MemberPositionTerm
from app.models.member_rank_term import MemberRankTerm, rank_label
from app.models.operational_rank import OperationalRank
from app.models.user import CURRENT_MEMBER_STATUSES, Position, User
from app.services.history_member_sync import HISTORY_MODULE, HistoryMemberSync
from app.services.history_notifications import (
    position_changes_notice,
    send_history_notice,
)
from app.services.history_service import (
    TERM_LINKS,
    service_years,
    term_links,
    title_key,
)
from app.services.organization_service import OrganizationService
from app.utils.org_timezone import local_date, resolve_scheduling_timezone
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

KIND_RANK = "rank"
_LISTED_KINDS = (POSITION_KIND_OFFICE, POSITION_KIND_COMMITTEE)

#: The ranks followed until the Historian says otherwise. Offices are followed
#: too; the other ranks and the committees are not.
_FOLLOWED_RANKS = frozenset({"fire_chief", "deputy_chief", "assistant_chief"})

ALREADY_SETTLED = (
    "One of these changes has already been answered. Reload to see what is left."
)


def _utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _this_second() -> datetime:
    """Now, as the database will hold it: it rounds a fraction up, which would
    put a change made in the same second before the moment it is followed from.
    """
    return datetime.now(timezone.utc).replace(microsecond=0)


@dataclass
class _Term:
    ref: str
    user_id: str
    followed: str
    name: str
    kind: str
    started_at: Optional[datetime]
    ended_at: Optional[datetime]
    started_on: Optional[date]
    ended_on: Optional[date]
    #: Only for a position since deleted: when it began to be followed.
    followed_since: Optional[datetime] = None


@dataclass
class PositionChange:
    """One member's time in one position, and which of its dates are asked."""

    terms: list[_Term]
    #: The position as the department names it now.
    name: str
    member_name: str = ""
    person_id: Optional[str] = None
    asks_start: bool = False
    asks_end: bool = False

    @property
    def first(self) -> _Term:
        return self.terms[0]

    @property
    def last(self) -> _Term:
        return max(self.terms, key=lambda t: t.ended_on or date.max)

    @property
    def id(self) -> str:
        return self.first.ref

    @property
    def user_id(self) -> str:
        return self.first.user_id

    @property
    def followed(self) -> str:
        return self.first.followed

    @property
    def started_on(self) -> Optional[date]:
        return self.first.started_on

    @property
    def ended_on(self) -> Optional[date]:
        return self.last.ended_on

    @property
    def changed_on(self) -> date:
        day = self.ended_on if self.asks_end else self.started_on
        assert day is not None
        return day

    def links(self) -> dict[str, list[str]]:
        """Its terms by the column a title on the record links to each in, the
        latest last."""
        links: dict[str, list[str]] = {column: [] for column in TERM_LINKS}
        for term in sorted(self.terms, key=lambda t: t.ended_on or date.max):
            source, _, term_id = term.ref.partition("-")
            links[f"{source}_term_id"].append(term_id)
        return links

    def asked(self) -> list[tuple[str, str]]:
        """Each asked date as the term it is from and which end of it."""
        asked = [(self.first.ref, "start")] if self.asks_start else []
        return [*asked, *([(self.last.ref, "end")] if self.asks_end else [])]


@dataclass
class PositionChangeGroup:
    """What is confirmed together: a handover, or one person's change."""

    name: str
    kind: str
    changes: list[PositionChange] = field(default_factory=list)


@dataclass
class ConfirmedDates:
    id: str
    started_on: Optional[date] = None
    ended_on: Optional[date] = None


@dataclass
class FollowedPosition:
    id: str
    name: str
    kind: str
    is_tracked: bool
    key: str
    tracked_since: datetime


def _rank_key(code: str) -> str:
    return f"rank:{code.strip().lower()}"


def _runs(terms: Iterable[_Term], ended: set[str]) -> list[list[_Term]]:
    """One member's terms in one position, joined where they touch.

    A position taken off and put back within a day was never given up, and the
    rank and the position that mirrors it are held at once. ``ended`` names the
    terms whose end is settled: what was given after one is a new time in it.
    """
    runs: list[list[_Term]] = []
    reaches = date.min
    for term in sorted(terms, key=lambda t: t.started_on or date.min):
        began = term.started_on or date.min
        ends = term.ended_on or date.max
        over = began >= reaches and any(
            t.ref in ended and t.ended_on == reaches for t in (runs or [[]])[-1]
        )
        touches = reaches == date.max or began <= reaches + timedelta(days=1)
        if runs and touches and not over:
            runs[-1].append(term)
            reaches = max(reaches, ends)
        else:
            runs.append([term])
            reaches = ends
    return runs


def _linked_refs(held: HistoricalMemberPeriodTitle) -> set[str]:
    return {
        f"{column.removesuffix('_term_id')}-{term_id}"
        for column, term_id in term_links(held).items()
        if term_id
    }


def _end_settled(reviews: dict[str, HistoryTermReview]) -> set[str]:
    return {ref for ref, review in reviews.items() if review.end_settled_at}


class HistoryPositionChanges:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Which positions are followed
    # ------------------------------------------------------------------

    async def followed(self, organization_id: str) -> list[FollowedPosition]:
        """Every rank, office and committee, and whether it is followed.

        A retired rank stays while somebody holds it or it was listed before:
        its holders keep it, so their last day is still to come.

        A position seen for the first time gets its row here. On a department's
        first look that is every one of them, followed from now on, so the
        officers it already has are not reported as news. One added later is
        followed from when it was made.
        """
        listed = await self._listed(organization_id)
        rows = await self._followed_rows(organization_id)
        missing = [key for key in listed if key not in rows]
        if missing:
            now = _this_second()
            for key in missing:
                _, kind, made, columns = listed[key]
                on = kind == POSITION_KIND_OFFICE or (
                    kind == KIND_RANK and columns["rank_code"] in _FOLLOWED_RANKS
                )
                # IGNORE: two people may open the list for the first time at
                # once, and the unique keys keep whichever row came first.
                await self.db.execute(
                    insert(HistoryTrackedPosition)
                    .prefix_with("IGNORE")
                    .values(
                        id=generate_uuid(),
                        organization_id=str(organization_id),
                        is_tracked=on,
                        tracked_since=(made or now) if rows else now,
                        **columns,
                    )
                )
            rows = await self._followed_rows(organization_id)
        return [
            FollowedPosition(
                id=rows[key].id,
                name=name,
                kind=kind,
                is_tracked=rows[key].is_tracked,
                key=key,
                tracked_since=_utc(rows[key].tracked_since),
            )
            for key, (name, kind, _, _) in listed.items()
            if key in rows
        ]

    async def _listed(
        self, organization_id: str
    ) -> dict[str, tuple[str, str, Optional[datetime], dict[str, Any]]]:
        ranks = await self.db.scalars(
            select(OperationalRank)
            .where(
                OperationalRank.organization_id == str(organization_id),
                or_(
                    OperationalRank.is_active.is_(True),
                    OperationalRank.rank_code.in_(
                        select(HistoryTrackedPosition.rank_code).where(
                            HistoryTrackedPosition.organization_id
                            == str(organization_id),
                            HistoryTrackedPosition.rank_code.is_not(None),
                        )
                    ),
                    OperationalRank.rank_code.in_(
                        select(User.rank).where(
                            User.organization_id == str(organization_id),
                            User.deleted_at.is_(None),
                            User.rank.is_not(None),
                        )
                    ),
                ),
            )
            .order_by(OperationalRank.sort_order, OperationalRank.display_name)
        )
        listed: dict[str, tuple[str, str, Optional[datetime], dict[str, Any]]] = {
            _rank_key(rank.rank_code): (
                rank.display_name,
                KIND_RANK,
                rank.created_at,
                {"rank_code": rank.rank_code},
            )
            for rank in ranks.all()
        }
        positions = await self.db.scalars(
            select(Position)
            .where(
                Position.organization_id == str(organization_id),
                Position.kind.in_(_LISTED_KINDS),
            )
            .order_by(Position.name)
        )
        for position in positions.all():
            if not position_mirrors_rank(position.slug, position.is_system):
                listed[f"position:{position.id}"] = (
                    position.name,
                    position.kind,
                    position.created_at,
                    {"position_id": position.id},
                )
        return listed

    async def _followed_rows(
        self, organization_id: str
    ) -> dict[str, HistoryTrackedPosition]:
        rows = await self.db.scalars(
            select(HistoryTrackedPosition).where(
                HistoryTrackedPosition.organization_id == str(organization_id)
            )
        )
        return {
            (
                _rank_key(row.rank_code)
                if row.rank_code
                else f"position:{row.position_id}"
            ): row
            for row in rows.all()
        }

    async def follow(
        self, organization_id: str, followed_id: str, is_tracked: bool
    ) -> Optional[HistoryTrackedPosition]:
        row: Optional[HistoryTrackedPosition] = await self.db.scalar(
            select(HistoryTrackedPosition)
            .where(
                HistoryTrackedPosition.id == str(followed_id),
                HistoryTrackedPosition.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is not None and row.is_tracked != is_tracked:
            row.is_tracked = is_tracked
            if is_tracked:
                row.tracked_since = _this_second()
            await self.db.flush()
        return row

    # ------------------------------------------------------------------
    # What is waiting
    # ------------------------------------------------------------------

    async def waiting(self, organization_id: str) -> list[PositionChangeGroup]:
        """The changes to confirm, oldest first, a handover as one group.

        A handover is a position with exactly one person leaving it and one
        other taking it. Where several people hold it, as with a board, who
        followed whom is not on file, so each person is their own group.
        """
        changes = await self._waiting(organization_id)
        kinds = {c.followed: c.first.kind for c in changes}
        by_position: dict[str, list[PositionChange]] = defaultdict(list)
        for change in changes:
            by_position[change.followed].append(change)
        groups: list[PositionChangeGroup] = []
        for key, found in by_position.items():
            left = [c for c in found if c.asks_end and not c.asks_start]
            took = [c for c in found if c.asks_start and not c.asks_end]
            handover = len(found) == 2 and len(left) == len(took) == 1
            groups.extend(
                PositionChangeGroup(found[-1].name, kinds[key], members)
                for members in ([left + took] if handover else [[c] for c in found])
            )
        return sorted(
            groups, key=lambda g: (min(c.changed_on for c in g.changes), g.name)
        )

    async def _waiting(
        self,
        organization_id: str,
        *,
        user_ids: Optional[Sequence[str]] = None,
        lock: bool = False,
    ) -> list[PositionChange]:
        names = {f.key: f.name for f in await self.followed(organization_id)}
        # A rank deleted since is not listed, but its row and terms remain.
        since = {
            key: _utc(row.tracked_since)
            for key, row in (await self._followed_rows(organization_id)).items()
            if row.is_tracked and (key in names or row.rank_code)
        }
        by_holder: dict[tuple[str, str], list[_Term]] = defaultdict(list)
        for term in await self._terms(organization_id, user_ids, lock):
            if term.followed_since is not None:
                since[term.followed] = term.followed_since
            if term.followed in since:
                by_holder[term.user_id, term.followed].append(term)
        reviews = await self._reviews(organization_id, lock)
        ended_on_record = await self._ended_on_record(organization_id)
        ended = ended_on_record | _end_settled(reviews)

        waiting = []
        for (_, key), terms in by_holder.items():
            for run in _runs(terms, ended):
                change = PositionChange(run, names.get(key) or run[-1].name)
                first, last = change.first, change.last
                if last.ended_on is not None and last.ended_on == first.started_on:
                    # Given and taken back in a day: a slip, not a term.
                    continue
                opened, closed = reviews.get(first.ref), reviews.get(last.ref)
                change.asks_start = (
                    first.started_at is not None
                    and _utc(first.started_at) >= since[key]
                    and not (opened and opened.start_settled_at)
                )
                change.asks_end = (
                    last.ended_at is not None
                    and _utc(last.ended_at) >= since[key]
                    and not (closed and closed.end_settled_at)
                    and not any(
                        t.ref in ended_on_record and t.ended_on == last.ended_on
                        for t in run
                    )
                )
                if change.asks_start or change.asks_end:
                    waiting.append(change)
        await self._name_members(organization_id, waiting)
        return sorted(waiting, key=lambda c: (c.changed_on, c.member_name, c.id))

    async def _terms(
        self, organization_id: str, user_ids: Optional[Sequence[str]], lock: bool
    ) -> list[_Term]:
        offices = (
            select(MemberPositionTerm, Position, HistoryTermReview)
            .select_from(MemberPositionTerm)
            .outerjoin(Position, Position.id == MemberPositionTerm.position_id)
            .outerjoin(
                HistoryTermReview,
                HistoryTermReview.position_term_id == MemberPositionTerm.id,
            )
            .join(User, User.id == MemberPositionTerm.user_id)
            .where(
                MemberPositionTerm.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                or_(
                    Position.kind.in_(_LISTED_KINDS),
                    and_(
                        Position.is_system.is_(True),
                        Position.slug.in_(sorted(RANK_MIRRORING_POSITION_SLUGS)),
                    ),
                    and_(
                        MemberPositionTerm.position_id.is_(None),
                        HistoryTermReview.followed_since.is_not(None),
                    ),
                ),
            )
        )
        ranks = (
            select(MemberRankTerm)
            .join(User, User.id == MemberRankTerm.user_id)
            .where(
                MemberRankTerm.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
        )
        if user_ids is not None:
            offices = offices.where(MemberPositionTerm.user_id.in_(user_ids))
            ranks = ranks.where(MemberRankTerm.user_id.in_(user_ids))
        if lock:
            offices = offices.with_for_update(
                read=True, of=MemberPositionTerm
            ).execution_options(populate_existing=True)
            ranks = ranks.with_for_update(
                read=True, of=MemberRankTerm
            ).execution_options(populate_existing=True)
        tz = await resolve_scheduling_timezone(self.db, organization_id)

        def day(moment: Optional[datetime]) -> Optional[date]:
            return local_date(moment, tz) if moment else None

        found = []
        for term, position, review in (await self.db.execute(offices)).all():
            if position is None:
                found.append(
                    _Term(
                        ref=f"position-{term.id}",
                        user_id=term.user_id,
                        followed=f"deleted:{title_key(term.position_name)}",
                        name=term.position_name,
                        kind=term.position_kind or POSITION_KIND_OFFICE,
                        started_at=term.started_at,
                        ended_at=term.ended_at,
                        started_on=day(term.started_at),
                        ended_on=day(term.ended_at),
                        followed_since=_utc(review.followed_since),
                    )
                )
                continue
            mirrors = position_mirrors_rank(position.slug, position.is_system)
            found.append(
                _Term(
                    ref=f"position-{term.id}",
                    user_id=term.user_id,
                    followed=(
                        _rank_key(position.slug)
                        if mirrors
                        else f"position:{position.id}"
                    ),
                    name=position.name,
                    kind=KIND_RANK if mirrors else position.kind,
                    started_at=term.started_at,
                    ended_at=term.ended_at,
                    started_on=day(term.started_at),
                    ended_on=day(term.ended_at),
                )
            )
        for rank in (await self.db.scalars(ranks)).all():
            found.append(
                _Term(
                    ref=f"rank-{rank.id}",
                    user_id=rank.user_id,
                    followed=_rank_key(rank.rank_code),
                    name=rank.rank_name,
                    kind=KIND_RANK,
                    started_at=rank.started_at,
                    ended_at=rank.ended_at,
                    started_on=day(rank.started_at),
                    ended_on=day(rank.ended_at),
                )
            )
        return found

    async def _reviews(
        self, organization_id: str, lock: bool = False
    ) -> dict[str, HistoryTermReview]:
        query = select(HistoryTermReview).where(
            HistoryTermReview.organization_id == str(organization_id)
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return {
            (
                f"position-{row.position_term_id}"
                if row.position_term_id
                else f"rank-{row.rank_term_id}"
            ): row
            for row in (await self.db.scalars(query)).all()
        }

    async def _ended(self, organization_id: str, lock: bool = False) -> set[str]:
        """The terms whose end the Historian has answered or the record has."""
        return await self._ended_on_record(organization_id) | _end_settled(
            await self._reviews(organization_id, lock)
        )

    async def _ended_on_record(self, organization_id: str) -> set[str]:
        """Offices whose end is on the record already: a member leaving the
        department has theirs written with the rest of their service."""
        found = await self.db.scalars(
            select(HistoricalMemberPeriodTitle.position_term_id)
            .join(
                MemberPositionTerm,
                MemberPositionTerm.id == HistoricalMemberPeriodTitle.position_term_id,
            )
            .where(
                MemberPositionTerm.organization_id == str(organization_id),
                HistoricalMemberPeriodTitle.held_to_date.is_not(None),
            )
        )
        return {f"position-{term_id}" for term_id in found.all()}

    async def _name_members(
        self, organization_id: str, changes: list[PositionChange]
    ) -> None:
        user_ids = {c.user_id for c in changes}
        if not user_ids:
            return
        members = await self.db.scalars(
            select(User).where(
                User.id.in_(user_ids), User.organization_id == str(organization_id)
            )
        )
        names = {m.id: m.full_name for m in members.all()}
        people = await self.linked_people(organization_id, user_ids)
        for change in changes:
            change.member_name = names.get(change.user_id) or ""
            person = people.get(change.user_id)
            change.person_id = person.id if person else None

    async def linked_people(
        self, organization_id: str, user_ids: Iterable[str]
    ) -> dict[str, HistoricalMember]:
        """Each account's record; the oldest, should there be two."""
        people = await self.db.scalars(
            select(HistoricalMember)
            .options(selectinload(HistoricalMember.service_periods))
            .where(
                HistoricalMember.organization_id == str(organization_id),
                HistoricalMember.user_id.in_(set(user_ids)),
            )
            .order_by(HistoricalMember.created_at.desc(), HistoricalMember.id.desc())
        )
        return {str(p.user_id): p for p in people.all()}

    # ------------------------------------------------------------------
    # The Historian's answer
    # ------------------------------------------------------------------

    async def confirm(
        self, organization_id: str, dates: Sequence[ConfirmedDates], actor_id: str
    ) -> list[str]:
        """Write each change to the member's record, starting one where there is
        none. Returns the records written."""
        changes = await self._to_settle(organization_id, [d.id for d in dates])
        given = {d.id: d for d in dates}
        sync = HistoryMemberSync(self.db)
        left_out = await self._left_out(organization_id, changes)
        written = []
        for change in changes:
            answer = given[change.id]
            if change.asks_start and answer.started_on is None:
                raise ValueError(f"Enter the first day for {change.member_name}")
            if change.asks_end and answer.ended_on is None:
                raise ValueError(f"Enter the last day for {change.member_name}")
            member = await self.db.get(User, change.user_id)
            assert member is not None
            written.append(
                await sync.position_confirmed(
                    member,
                    change.name,
                    change.links(),
                    held_from=(
                        answer.started_on if change.asks_start else change.started_on
                    ),
                    held_to=answer.ended_on if change.asks_end else None,
                    starts=change.asks_start,
                    left_out=left_out.get(change.user_id, set()),
                    actor_id=actor_id,
                )
            )
        await self._settle(organization_id, changes, actor_id)
        return written

    async def _left_out(
        self, organization_id: str, confirmed: list[PositionChange]
    ) -> dict[str, set[str]]:
        """What a record started by these answers must not carry, by member: the
        terms still waiting for an answer and those answered "don't record"."""
        user_ids = sorted({c.user_id for c in confirmed})
        answering = {c.id for c in confirmed}
        waiting = {
            c.id
            for c in await self._waiting(organization_id, user_ids=user_ids, lock=True)
        }
        answered = {
            ref
            for ref, review in (await self._reviews(organization_id, lock=True)).items()
            if review.start_settled_at or review.end_settled_at
        }
        by_holder: dict[tuple[str, str], list[_Term]] = defaultdict(list)
        for term in await self._terms(organization_id, user_ids, lock=True):
            by_holder[term.user_id, term.followed].append(term)
        ended = await self._ended(organization_id, lock=True)
        left_out: dict[str, set[str]] = defaultdict(set)
        for (user_id, _), terms in by_holder.items():
            for run in _runs(terms, ended):
                refs = {t.ref for t in run}
                if run[0].ref in answering:
                    continue
                if run[0].ref in waiting or refs & answered:
                    left_out[user_id] |= refs
        return left_out

    async def dismiss(
        self, organization_id: str, change_ids: Sequence[str], actor_id: str
    ) -> None:
        changes = await self._to_settle(organization_id, change_ids)
        await self._settle(organization_id, changes, actor_id)

    async def _to_settle(
        self, organization_id: str, change_ids: Sequence[str]
    ) -> list[PositionChange]:
        """The changes named, still waiting once their members are locked.

        The members first, the order every status change locks them in. The
        reads after it are locking ones, so a second answer sent at the same
        moment waits, and then finds nothing left to answer (pitfall #27).
        """
        wanted = set(change_ids)
        user_ids = sorted(
            {c.user_id for c in await self._waiting(organization_id) if c.id in wanted}
        )
        if user_ids:
            await self.db.execute(
                select(User.id)
                .where(
                    User.id.in_(user_ids), User.organization_id == str(organization_id)
                )
                .order_by(User.id)
                .with_for_update()
            )
        changes = [
            c
            for c in await self._waiting(organization_id, user_ids=user_ids, lock=True)
            if c.id in wanted
        ]
        if len(changes) != len(wanted):
            raise ValueError(ALREADY_SETTLED)
        return changes

    async def _settle(
        self, organization_id: str, changes: list[PositionChange], actor_id: str
    ) -> None:
        reviews = await self._reviews(organization_id, lock=True)
        now = datetime.now(timezone.utc)
        for change in changes:
            for ref, side in change.asked():
                review = self._review(organization_id, reviews, ref)
                setattr(review, f"{side}_settled_at", now)
                review.settled_by = actor_id
        await self.db.flush()

    def _review(
        self, organization_id: str, reviews: dict[str, HistoryTermReview], ref: str
    ) -> HistoryTermReview:
        review = reviews.get(ref)
        if review is None:
            source, _, term_id = ref.partition("-")
            review = HistoryTermReview(
                organization_id=str(organization_id), **{f"{source}_term_id": term_id}
            )
            self.db.add(review)
            reviews[ref] = review
        return review

    # ------------------------------------------------------------------
    # Telling the Historian
    # ------------------------------------------------------------------

    async def tell_historians(self, organization_id: str) -> int:
        """One notice for every change they have not been told of.

        Sent, then stamped: a crash between the two sends the notice again,
        which is better than a change nobody hears of (pitfall #36). One that
        reached nobody is not stamped, so a later run sends it again.
        """
        enabled = await OrganizationService(self.db).get_enabled_modules(
            organization_id
        )
        if HISTORY_MODULE not in enabled.enabled_modules:
            return 0
        changes = await self._waiting(organization_id)
        reviews = await self._reviews(organization_id)
        untold = [
            (change, ref, side)
            for change in changes
            for ref, side in change.asked()
            if ref not in reviews
            or getattr(reviews[ref], f"{side}_notified_at") is None
        ]
        if untold:
            names = sorted({change.name for change, _, _ in untold})
            told = await send_history_notice(
                str(organization_id),
                await self._historians(organization_id),
                position_changes_notice(names),
            )
            if not told:
                return 0
            now = datetime.now(timezone.utc)
            for _, ref, side in untold:
                review = self._review(organization_id, reviews, ref)
                setattr(review, f"{side}_notified_at", now)
        await self.db.flush()
        return len(untold)

    async def _historians(self, organization_id: str) -> list[str]:
        from app.api.dependencies import duty_holders

        members = await self.db.scalars(
            select(User)
            .options(selectinload(User.positions))
            .where(User.organization_id == str(organization_id), User.is_active)
        )
        return [
            str(u.id) for u in duty_holders(members.unique().all(), "history.manage")
        ]

    # ------------------------------------------------------------------
    # Members serving now
    # ------------------------------------------------------------------

    async def serving_members(
        self,
        organization_id: str,
        *,
        search: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        """The members on the roster, each with their record if they have one.

        No service dates for one without a record: those belong to the
        membership's own managers (owner decision, 2026-12-20).
        """
        conditions = [
            User.organization_id == str(organization_id),
            User.status.in_(CURRENT_MEMBER_STATUSES),
            User.deleted_at.is_(None),
        ]
        for word in (search or "").split():
            pattern = like_pattern(word)
            conditions.append(
                or_(
                    *(
                        column.ilike(pattern, escape=LIKE_ESCAPE_CHAR)
                        for column in (
                            User.first_name,
                            User.last_name,
                            User.preferred_name,
                        )
                    )
                )
            )
        total = int(
            await self.db.scalar(select(func.count(User.id)).where(*conditions)) or 0
        )
        members = (
            await self.db.scalars(
                select(User)
                .options(selectinload(User.positions))
                .where(*conditions)
                .order_by(User.last_name, User.first_name, User.id)
                .limit(limit)
                .offset(offset)
            )
        ).all()
        people = await self.linked_people(organization_id, [m.id for m in members])
        ranks = await self._rank_names(organization_id)
        items = []
        for member in members:
            person = people.get(member.id)
            items.append(
                {
                    "user_id": member.id,
                    "name": member.full_name,
                    "positions": list(self._held(member, ranks).values()),
                    "person_id": person.id if person else None,
                    "publication_level": person.publication_level if person else None,
                    "service_years": (
                        service_years(person.service_periods) if person else None
                    ),
                }
            )
        return items, total

    async def _rank_names(self, organization_id: str) -> dict[str, str]:
        rows = await self.db.execute(
            select(OperationalRank.rank_code, OperationalRank.display_name).where(
                OperationalRank.organization_id == str(organization_id)
            )
        )
        return {code.lower(): name for code, name in rows.all()}

    @staticmethod
    def _held(member: User, ranks: dict[str, str]) -> dict[str, str]:
        """The member's rank, then their offices and committees, each under the
        key it is followed by. The position that mirrors their rank is the
        rank."""
        rank = (member.rank or "").strip()
        held = {}
        if rank:
            held[_rank_key(rank)] = ranks.get(rank.lower()) or rank_label(rank)
        for position in sorted(member.positions, key=lambda p: p.name):
            if position_mirrors_rank(position.slug, position.is_system):
                held.setdefault(_rank_key(position.slug), position.name)
            elif position.kind in _LISTED_KINDS:
                held[f"position:{position.id}"] = position.name
        return held

    async def held_now(
        self, person: HistoricalMember
    ) -> tuple[Optional[list[dict[str, Any]]], set[str]]:
        """What the person's own account holds today; None for somebody who is
        not serving, or whose record is not linked to an account. With it, the
        entries on the record that are those positions.

        ``since`` is the day on the record where it gives one, since the
        Historian may have corrected it, and otherwise the day the application
        recorded.
        """
        if person.user_id is None:
            return None, set()
        organization_id = str(person.organization_id)
        member = await self.db.scalar(
            select(User)
            .options(selectinload(User.positions))
            .where(
                User.id == person.user_id,
                User.organization_id == organization_id,
                User.status.in_(CURRENT_MEMBER_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        if member is None:
            return None, set()
        by_position: dict[str, list[_Term]] = defaultdict(list)
        for term in await self._terms(organization_id, [member.id], lock=False):
            by_position[term.followed].append(term)
        ended = await self._ended(organization_id)
        open_runs = {
            key: run
            for key, terms in by_position.items()
            for run in _runs(terms, ended)
            if any(t.ended_at is None for t in run)
        }
        unfinished = [
            t
            for period in person.service_periods
            if period.end_date is None
            for t in period.titles
            if t.held_to_date is None
        ]
        current: set[str] = set()
        held = []
        ranks = await self._rank_names(organization_id)
        for key, name in self._held(member, ranks).items():
            run = open_runs.get(key, [])
            refs = {term.ref for term in run}
            # By the term it was copied from, since either side's name may have
            # changed; by name only where no term says which time it was.
            entries = [t for t in unfinished if refs & _linked_refs(t)] + [
                t
                for t in unfinished
                if not _linked_refs(t) and title_key(t.title.name) == title_key(name)
            ]
            current |= {str(t.id) for t in entries}
            recorded = next((t for t in entries if t.held_from_date), None)
            began = run[0].started_on if run else None
            held.append(
                {
                    "name": name,
                    "since": recorded.held_from_date if recorded else began,
                    "since_precision": (
                        recorded.held_from_precision if recorded else DatePrecision.DAY
                    ),
                    "since_circa": bool(recorded and recorded.held_from_circa),
                }
            )
        return held, current
