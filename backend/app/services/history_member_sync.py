"""Keep the archive in step when members leave the department and return.

A member who leaves gets a past-member record, linked to their account, without
anyone having to remember to start one (owner decision, 2026-12-21). It is a
draft: the Historian decides what is published. It carries the name, badge
number, rank, dates of service, and the offices and committees they held, and
nothing about why they left. The one exception is a member who died: the period
their service ended with says so.

The account is untouched. Whoever manages the membership brings the person back
through Reactivate, a status change or Undo drop, and the record follows: a
return adds a new period of service, and an undone drop puts the record back as
it was.

Every method runs inside the caller's status-change transaction and does not
commit. The caller holds the member row's lock, which is what stops two status
changes from each starting a record (pitfall #27). The Historian's edits do not
take that lock, so what a decision here rests on is read with locking reads.
"""

from datetime import date, timedelta
from typing import Any, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.history import (
    DatePrecision,
    HistoricalMember,
    HistoricalMemberRelation,
    HistoricalMemberServicePeriod,
    HistoryRevision,
    HistoryTitle,
    PublicationLevel,
)
from app.models.member_rank_term import MemberRankTerm
from app.models.operational_rank import OperationalRank
from app.models.user import MemberServicePeriod, User
from app.services.history_service import (
    RECORD_MEMBER,
    HistoryService,
    normalize_partial_date,
    title_dates,
    title_key,
)
from app.services.member_position_term_service import position_history_for
from app.services.member_service_history_service import (
    implicit_separation_date,
    is_separated,
)
from app.services.organization_service import OrganizationService
from app.utils.org_timezone import resolve_scheduling_timezone, today_in
from app.utils.partial_dates import ends_before_it_starts, last_day, partial_date_text

HISTORY_MODULE = "history"

NOTE_LEFT = "Left the department"
NOTE_DECEASED = "Deceased"
NOTE_STARTED = "Started from the member list"
NOTE_RETURNED = "Returned to the department"
NOTE_DROP_UNDONE = "Drop undone"
NOTE_POSITION_CONFIRMED = "Position change confirmed"


def _period_values(period: HistoricalMemberServicePeriod) -> dict[str, Any]:
    """A stored period as ``replace_periods`` takes it, losing nothing."""
    return {
        "start_date": period.start_date,
        "start_precision": period.start_precision,
        "start_circa": period.start_circa,
        "end_date": period.end_date,
        "end_precision": period.end_precision,
        "end_circa": period.end_circa,
        "is_ongoing": period.is_ongoing,
        "notes": period.notes,
        "titles": [
            {
                "title_id": t.title_id,
                "held_id": t.id,
                "position_term_id": t.position_term_id,
                **title_dates(t),
            }
            for t in period.titles
        ],
    }


# The importer stamps the status before the database stamps the row.
_CREATED_TOGETHER = timedelta(minutes=5)


def _stint_values(start: Optional[date], end: Optional[date]) -> dict[str, Any]:
    return {
        "start_date": start,
        "start_precision": DatePrecision.DAY,
        "end_date": end,
        "end_precision": DatePrecision.DAY,
        "is_ongoing": end is None,
        "titles": [],
    }


def _open_period(
    periods: list[dict[str, Any]], stint_start: Optional[date]
) -> Optional[dict[str, Any]]:
    """The period still running, or failing that the last one, where its end
    was never filled in and it began in the same year as the stint."""
    ongoing = [period for period in periods if period["is_ongoing"]]
    if ongoing:
        return ongoing[-1]
    if not periods:
        return None
    last = periods[-1]
    start: Optional[date] = last["start_date"]
    began_together = (
        start is None or stint_start is None or start.year == stint_start.year
    )
    return last if last["end_date"] is None and began_together else None


def _covers(period: dict[str, Any], day: date) -> bool:
    """Whether a closed period already accounts for service on ``day``.

    A year-only or month-only end is stored as its first day, so the day is
    brought down to the same precision before comparing.
    """
    start: Optional[date] = period["start_date"]
    end: Optional[date] = period["end_date"]
    if end is None:
        return False
    settled_end = normalize_partial_date(day, period["end_precision"])
    settled_start = normalize_partial_date(day, period["start_precision"])
    if settled_end is None or settled_start is None:
        return False
    return (start is None or start <= settled_start) and end >= settled_end


def _period_of(periods: list[dict[str, Any]], office: dict[str, Any]) -> int:
    """The period an office began in, or the last one begun before it. A year
    counts from its last day, so an office of the year somebody joined belongs
    to that stint."""
    began = last_day(office["started_on"], office["started_precision"])
    index = 0
    for position, period in enumerate(periods):
        start: Optional[date] = period["start_date"]
        if start is None or start <= began:
            index = position
    return index


def _joined(
    periods: list[dict[str, Any]], copied: list[dict[str, Any]]
) -> dict[str, Any]:
    """One entry for a position taken off somebody and given back at once,
    which is one time in it though it was copied as several. It begins with
    the first of them and ends, if it has, with the last."""
    kept = max(copied, key=lambda t: t["held_to_date"] or date.max)
    first = min(copied, key=lambda t: t["held_from_date"] or date.min)
    kept.update({k: v for k, v in first.items() if k.startswith("held_from_")})
    for period in periods:
        period["titles"] = [
            t
            for t in period["titles"]
            if t is kept or not any(t is other for other in copied)
        ]
    return kept


def _entry_for(
    periods: list[dict[str, Any]],
    title_id: str,
    term_ids: list[str],
    *,
    starts: bool,
    held_to: Optional[date],
    taken_up_again: bool,
) -> Optional[dict[str, Any]]:
    """The entry already on the record for a position whose dates have been
    confirmed: one copied from the same term, or else the latest with no last
    day. A new term does not take over an entry that has a first day of its
    own, which is an earlier time in the same position. Nor does a last day go
    on an entry begun after it, or on that day by somebody who has since taken
    it up again, which is a later time in it."""
    entries: list[dict[str, Any]] = [t for period in periods for t in period["titles"]]
    copied = [t for t in entries if t["position_term_id"] in term_ids]
    if copied:
        return _joined(periods, copied)
    unfinished = [
        t
        for t in entries
        if str(t["title_id"]) == title_id
        and t["held_to_date"] is None
        and not (starts and t["held_from_date"])
        and not (held_to and t["held_from_date"] and t["held_from_date"] > held_to)
        and not (taken_up_again and held_to and t["held_from_date"] == held_to)
    ]
    latest: Optional[dict[str, Any]] = max(
        unfinished, key=lambda t: t["held_from_date"] or date.min, default=None
    )
    return latest


def _office_note(name: str, held: dict[str, Any]) -> str:
    began = partial_date_text(
        held["held_from_date"], held["held_from_precision"], held["held_from_circa"]
    )
    if held["held_to_date"] is None:
        return f"{name}, from {began}"
    ended = partial_date_text(
        held["held_to_date"], held["held_to_precision"], held["held_to_circa"]
    )
    return f"{name}, {began} to {ended}"


class HistoryMemberSync:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.history = HistoryService(db)

    # ------------------------------------------------------------------
    # The three moments
    # ------------------------------------------------------------------

    async def member_left(
        self, member: User, actor_id: str, *, deceased: bool = False
    ) -> Optional[str]:
        """Close the member's record, or start one. Returns a new record's id.

        Called once the service stint is closed: that is where the dates come
        from.

        A record is only started while the History module is on. One that
        already exists is kept right either way, so turning the module off for
        a month does not leave somebody "serving" for good.
        """
        await self.db.flush()
        stints = await self._stints(member)
        person = await self._linked_person(member)
        if person is not None:
            if stints:
                start, end = stints[-1]
                await self._close(member, person, start, end, actor_id, deceased)
            return None
        if not (member.last_name or "").strip():
            return None
        organization_id = str(member.organization_id)
        enabled = await OrganizationService(self.db).get_enabled_modules(
            organization_id
        )
        if HISTORY_MODULE not in enabled.enabled_modules:
            return None

        periods = [_stint_values(s, e) for s, e in stints]
        if periods and deceased:
            periods[-1]["notes"] = NOTE_DECEASED
        person = await self._start(member, periods, NOTE_LEFT, actor_id)
        person.departure_revision_number = person.revision_number
        left_on = stints[-1][1] if stints else None
        person.departure_closed_on = left_on
        if left_on is not None:
            person.departure_closed_offices = {
                office["id"]: left_on.isoformat()
                for held, office in await self._office_titles(
                    member, [_period_values(p) for p in person.service_periods]
                )
                if office["ended_on"] is None and held["held_to_date"] == left_on
            }
        await self.db.flush()
        return str(person.id)

    async def start_record(
        self,
        organization_id: str,
        user_id: str,
        actor_id: str,
        *,
        left_out: Optional[set[str]] = None,
    ) -> HistoricalMember:
        """The Historian's own start of a record from a member's account."""
        member = await self.db.scalar(
            select(User)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
            # Before the stints, the order the service editor and every status
            # change lock them in.
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if member is None:
            raise ValueError("Member not found")
        periods = [_stint_values(s, e) for s, e in await self._stints(member)]
        if not is_separated(member.status):
            periods.append(_stint_values(await self._current_start(member), None))
        elif not periods:
            periods = await self._estimated_service(member)
        return await self._start(member, periods, NOTE_STARTED, actor_id, left_out)

    async def member_returned(
        self, member: User, rejoin_date: date, actor_id: str
    ) -> None:
        """Add the new period of service to the member's record, if any."""
        person = await self._linked_person(member)
        if person is None:
            return
        periods = [_period_values(p) for p in person.service_periods]
        if any(p["is_ongoing"] for p in periods):
            return
        periods.append(_stint_values(rejoin_date, None))
        await self._save(person, periods, NOTE_RETURNED, actor_id)

    async def drop_undone(self, member: User, actor_id: str) -> None:
        """Take back what ``member_left`` did.

        A record the drop started is deleted, unless somebody has worked on it
        since: then it stays, showing the member as still serving.
        """
        person = await self._linked_person(member)
        if person is None:
            return
        if await self._is_untouched(person):
            await self.history.delete_person(person)
            return
        dropped_on = person.departure_closed_on
        ended = person.departure_closed_offices or {}
        person.departure_closed_on = None
        person.departure_closed_offices = None
        periods = [_period_values(p) for p in person.service_periods]
        reopened = await self._reopen_offices(member, periods, ended)
        # None where the Historian had already written the service down.
        for period in reversed(periods) if dropped_on is not None else ():
            # Only the end the drop wrote, to the day. A date the Historian
            # corrected since is theirs.
            if (
                period["end_date"] == dropped_on
                and period["end_precision"] == DatePrecision.DAY
            ):
                period.update(end_date=None, end_circa=False, is_ongoing=True)
                if period["notes"] == NOTE_DECEASED:
                    period["notes"] = None
                reopened = True
                break
        if reopened:
            await self._save(person, periods, NOTE_DROP_UNDONE, actor_id)

    async def position_confirmed(
        self,
        member: User,
        name: str,
        term_ids: list[str],
        *,
        held_from: Optional[date],
        held_to: Optional[date],
        starts: bool,
        taken_up_again: bool,
        left_out: set[str],
        actor_id: str,
    ) -> str:
        """Put the dates the Historian confirmed for a position on the member's
        record, starting one where there is none. Returns the record's id.

        ``starts`` says the first day is one of those dates; otherwise
        ``held_from`` is used only where the record has no entry to end.
        ``term_ids`` are the position terms it covers, the latest last.
        ``taken_up_again`` says a later time in the position is on the record.
        ``left_out`` names the rank and position terms (``rank-<id>``,
        ``position-<id>``) a record started here must not carry.
        """
        organization_id = str(member.organization_id)
        person = await self._linked_person(member)
        if person is None:
            person = await self.start_record(
                organization_id, str(member.id), actor_id, left_out=left_out
            )
        title_id = await self._office_title_id(organization_id, name, actor_id)
        if title_id is None:
            raise ValueError(
                f"{name} is retired in History's list of titles. Bring it back "
                "there first, or choose not to record this change"
            )
        periods = [_period_values(p) for p in person.service_periods]
        if not periods:
            periods = [_stint_values(None, None)]
            periods[0]["is_ongoing"] = not is_separated(member.status)
        held = _entry_for(
            periods,
            title_id,
            term_ids,
            starts=starts,
            held_to=held_to,
            taken_up_again=taken_up_again,
        )
        if held is None:
            held = {
                "title_id": title_id,
                "position_term_id": term_ids[-1] if term_ids else None,
            }
            day = held_from or held_to
            index = len(periods) - 1
            if day is not None:
                index = _period_of(
                    periods,
                    {"started_on": day, "started_precision": DatePrecision.DAY},
                )
            periods[index]["titles"].append(held)
            starts = held_from is not None
        if starts:
            held.update(
                held_from_date=held_from,
                held_from_precision=DatePrecision.DAY,
                held_from_circa=False,
            )
        if held_to is not None:
            held.update(
                held_to_date=held_to,
                held_to_precision=DatePrecision.DAY,
                held_to_circa=False,
            )
        await self._save(person, periods, NOTE_POSITION_CONFIRMED, actor_id)
        return str(person.id)

    async def refuse_present_positions(
        self, person: HistoricalMember, periods: list[dict[str, Any]]
    ) -> None:
        """A member's present positions come from the membership, so the
        Historian may not write one into the record of somebody still serving.

        A position with no last day, in a period with none, is one held now.
        Those already on the record were put there from the membership.
        """
        if person.user_id is None:
            return
        status = await self.db.scalar(
            select(User.status).where(
                User.id == person.user_id,
                User.organization_id == person.organization_id,
                User.deleted_at.is_(None),
            )
        )
        if status is None or is_separated(status):
            return
        on_record = {
            (str(t.title_id), t.held_from_date)
            for p in person.service_periods
            for t in p.titles
            if t.held_to_date is None
        }
        for period in periods:
            if period.get("end_date") is not None:
                continue
            entries = period.get("titles")
            if entries is None:
                entries = [{"title_id": t} for t in period.get("title_ids") or []]
            for entry in entries:
                began = normalize_partial_date(
                    entry.get("held_from_date"),
                    entry.get("held_from_precision") or DatePrecision.YEAR,
                )
                if (
                    entry.get("held_to_date") is None
                    and (str(entry["title_id"]), began) not in on_record
                ):
                    raise ValueError(
                        "Enter when they left this position; a year is enough. "
                        "Positions a member holds now come from the membership "
                        "record"
                    )

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    async def _start(
        self,
        member: User,
        periods: list[dict[str, Any]],
        note: str,
        actor_id: str,
        left_out: Optional[set[str]] = None,
    ) -> HistoricalMember:
        """A draft with the member's name, service, rank and offices, but for
        the terms ``left_out`` names."""
        person = await self.history.create_from_member(
            str(member.organization_id), str(member.id), actor_id
        )
        if not periods:
            return person
        left_out = left_out or set()
        rank_term = await self.db.scalar(
            select(MemberRankTerm.id).where(
                MemberRankTerm.organization_id == str(member.organization_id),
                MemberRankTerm.user_id == str(member.id),
                MemberRankTerm.ended_at.is_(None),
            )
        )
        if f"rank-{rank_term}" not in left_out:
            title_id = await self._rank_title_id(member)
            if title_id:
                periods[-1]["titles"] = [{"title_id": title_id}]
        await self._add_offices(member, periods, actor_id, left_out)
        return await self.history.replace_periods(
            person, periods, edit_kind="minor", edit_note=note, actor_id=actor_id
        )

    async def _estimated_service(self, member: User) -> list[dict[str, Any]]:
        """Service for a former member with no stints on file: from the hire
        date to the day the member's profile estimates they left. With no hire
        date the start is left blank, so what they held still has a period to
        sit on. An account created for somebody who had already left, as the
        shift history import does, says nothing about when that was, and its
        end is left blank."""
        start = member.hire_date
        changed, created = member.status_changed_at, member.created_at
        if changed is None or (created and abs(changed - created) <= _CREATED_TOGETHER):
            return [{**_stint_values(start, None), "is_ongoing": False}]
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        left = implicit_separation_date(member, today_in(tz), tz)
        period = _stint_values(start if start and start <= left else None, left)
        return [{**period, "end_circa": True}]

    async def _office_titles(
        self, member: User, periods: list[dict[str, Any]]
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """Each title on the record that is one of the member's offices, with
        that office. One copied from the office is linked to it. One the
        Historian wrote is matched on the title and the day it was taken up.
        """
        organization_id = str(member.organization_id)
        history = await position_history_for(
            self.db, str(member.id), organization_id, for_update=True
        )
        held_titles = [held for period in periods for held in period["titles"]]
        matched: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for office in history:
            # The Historian may list one office under two periods of service.
            linked = [h for h in held_titles if h["position_term_id"] == office["id"]]
            if linked:
                matched.extend((held, office) for held in linked)
                continue
            title = await self.history._title_by_key(
                organization_id, title_key(office["name"])[:150]
            )
            began = normalize_partial_date(
                office["started_on"], office["started_precision"]
            )
            matched.extend(
                (held, office)
                for held in held_titles
                if title is not None
                and not held["position_term_id"]
                and str(held["title_id"]) == str(title.id)
                and held["held_from_date"] == began
            )
        return matched

    async def _close_offices(
        self,
        member: User,
        periods: list[dict[str, Any]],
        left_on: date,
    ) -> dict[str, str]:
        """End the offices copied while they were still held. Returns the end
        written for each, as ``departure_closed_offices`` keeps them."""
        closed: dict[str, str] = {}
        for held, office in await self._office_titles(member, periods):
            if held["held_to_date"] is not None:
                continue
            ended, precision = office["ended_on"], office["ended_precision"]
            if ended is None:
                ended, precision = left_on, DatePrecision.DAY
            if not ends_before_it_starts(
                held["held_from_date"], held["held_from_precision"], ended, precision
            ):
                held.update(
                    held_to_date=ended,
                    held_to_precision=precision,
                    held_to_circa=office["ended_circa"],
                )
                closed[office["id"]] = ended.isoformat()
        return closed

    async def _reopen_offices(
        self,
        member: User,
        periods: list[dict[str, Any]],
        ended: dict[str, str],
    ) -> bool:
        """Take back the ends the drop gave offices the member still holds."""
        reopened = False
        for held, office in await self._office_titles(member, periods):
            if (
                office["ended_on"] is None
                and held["held_to_date"] is not None
                and held["held_to_date"].isoformat() == ended.get(office["id"])
                and held["held_to_precision"] == DatePrecision.DAY
            ):
                held.update(held_to_date=None, held_to_circa=False)
                reopened = True
        return reopened

    async def _current_start(self, member: User) -> Optional[date]:
        """When the service still running began; the hire date unless a stint
        for it is on file."""
        started: Optional[date] = await self.db.scalar(
            select(MemberServicePeriod.start_date)
            .where(
                MemberServicePeriod.organization_id == str(member.organization_id),
                MemberServicePeriod.user_id == str(member.id),
                MemberServicePeriod.end_date.is_(None),
            )
            .order_by(MemberServicePeriod.start_date.desc())
            .limit(1)
            # A plain read would miss a stint begun while the member's row was
            # waited for, which the locking read of the closed ones sees.
            .with_for_update()
        )
        return started or member.hire_date

    async def _add_offices(
        self,
        member: User,
        periods: list[dict[str, Any]],
        actor_id: str,
        left_out: set[str],
    ) -> None:
        """Put each office and committee held on the period it began in.

        Each term is an entry of its own, so an earlier spell in the same
        office sits beside the later one. An office whose title the Historian
        has retired goes in the period's notes.

        An office still held ends with the last period, whichever period it
        began in: a member who came back may have kept it all along.
        """
        left_on: Optional[date] = periods[-1]["end_date"]
        organization_id = str(member.organization_id)
        history = await position_history_for(
            self.db, str(member.id), organization_id, for_update=True
        )
        asides: dict[int, list[str]] = {}
        for office in history:
            if f"position-{office['id']}" in left_out:
                continue
            index = _period_of(periods, office)
            period = periods[index]
            title_id = await self._office_title_id(
                organization_id, office["name"], actor_id
            )
            held = {
                "title_id": title_id,
                "position_term_id": office["id"],
                "held_from_date": office["started_on"],
                "held_from_precision": office["started_precision"],
                "held_from_circa": office["started_circa"],
                # Held to the day they left, where nobody took them off it.
                "held_to_date": office["ended_on"] or left_on,
                "held_to_precision": office["ended_precision"],
                "held_to_circa": office["ended_circa"],
            }
            if ends_before_it_starts(
                held["held_from_date"],
                held["held_from_precision"],
                held["held_to_date"],
                held["held_to_precision"],
            ):
                # Assigned after a leaving date the officer set in the past.
                held["held_to_date"] = None
            # The member's rank, put there with no dates.
            on_file = next(
                (
                    t
                    for t in period["titles"]
                    if t["title_id"] == title_id and "held_from_date" not in t
                ),
                None,
            )
            if title_id is None:
                asides.setdefault(index, []).append(_office_note(office["name"], held))
            elif on_file:
                on_file.update(held)
            else:
                period["titles"].append(held)
        for index, lines in asides.items():
            periods[index]["notes"] = "Also held: " + "; ".join(lines) + "."

    async def _office_title_id(
        self, organization_id: str, name: str, actor_id: str
    ) -> Optional[str]:
        """The department's title for an office, added to its list if it is not
        there yet; None where the Historian has retired it."""
        await self.history.ensure_titles_seeded(organization_id)
        key = title_key(name)[:150]
        title = await self.history._title_by_key(organization_id, key)
        if title is None:
            try:
                async with self.db.begin_nested():
                    title = await self.history.create_title(
                        organization_id, name, actor_id
                    )
            except IntegrityError:
                # Another member's record added it first. A locking read,
                # because this transaction's snapshot predates that one.
                title = await self.db.scalar(
                    select(HistoryTitle)
                    .where(
                        HistoryTitle.organization_id == organization_id,
                        HistoryTitle.name_key == key,
                    )
                    .with_for_update(read=True)
                )
                if title is None:
                    raise
        return None if title.is_retired else str(title.id)

    async def _linked_person(self, member: User) -> Optional[HistoricalMember]:
        """The record linked to this account; the oldest, should there be two."""
        person_id = await self.db.scalar(
            select(HistoricalMember.id)
            .where(
                HistoricalMember.organization_id == str(member.organization_id),
                HistoricalMember.user_id == str(member.id),
            )
            .order_by(HistoricalMember.created_at, HistoricalMember.id)
            .limit(1)
            .with_for_update()
        )
        if person_id is None:
            return None
        return await self.history.get_person(
            str(member.organization_id), person_id, for_update=True
        )

    async def _stints(self, member: User) -> list[tuple[Optional[date], date]]:
        """The member's closed stints, oldest first. The stints' own notes and
        how each one ended are personnel matters and are not copied."""
        rows = await self.db.scalars(
            select(MemberServicePeriod)
            .where(
                MemberServicePeriod.organization_id == str(member.organization_id),
                MemberServicePeriod.user_id == str(member.id),
                MemberServicePeriod.end_date.is_not(None),
            )
            .with_for_update()
        )
        stints = []
        for row in rows.all():
            if row.end_date is None:
                continue
            start = row.start_date or member.hire_date
            if start is not None and start > row.end_date:
                start = None
            stints.append((start, row.end_date))
        return sorted(stints, key=lambda stint: stint[1])

    async def _close(
        self,
        member: User,
        person: HistoricalMember,
        start: Optional[date],
        end: date,
        actor_id: str,
        deceased: bool,
    ) -> None:
        # Undo drop may only take back an end this departure wrote.
        person.departure_closed_on = None
        person.departure_closed_offices = None
        periods = [_period_values(p) for p in person.service_periods]
        current = _open_period(periods, start)
        if current is not None:
            if ends_before_it_starts(
                current["start_date"],
                current["start_precision"],
                end,
                DatePrecision.DAY,
            ):
                # The Historian's start is later than the day they left. One of
                # the two is wrong, and that is for the Historian to settle.
                return
            current.update(
                end_date=end,
                end_precision=DatePrecision.DAY,
                end_circa=False,
                is_ongoing=False,
            )
        elif any(_covers(period, end) for period in periods):
            # The Historian has already written this service down, but an office
            # copied while it was held may still be open.
            person.departure_closed_offices = await self._close_offices(
                member, periods, end
            )
            if person.departure_closed_offices:
                await self._save(person, periods, NOTE_LEFT, actor_id)
            return
        else:
            current = _stint_values(start, end)
            periods.append(current)
        # The Historian's own words about the period are kept.
        if deceased and not (current.get("notes") or "").strip():
            current["notes"] = NOTE_DECEASED
        person.departure_closed_on = end
        person.departure_closed_offices = await self._close_offices(
            member, periods, end
        )
        await self._save(person, periods, NOTE_LEFT, actor_id)

    async def _save(
        self,
        person: HistoricalMember,
        periods: list[dict[str, Any]],
        note: str,
        actor_id: str,
    ) -> None:
        # Substantial: a record the public already sees keeps its last cleared
        # version until the Historian has this one cleared, so a status change
        # never publishes anything.
        await self.history.replace_periods(
            person,
            periods,
            edit_kind="substantial",
            edit_note=note,
            actor_id=actor_id,
        )

    async def _rank_title_id(self, member: User) -> Optional[str]:
        """The department's title for the member's rank, if it lists one."""
        if not member.rank:
            return None
        organization_id = str(member.organization_id)
        name = await self.db.scalar(
            select(OperationalRank.display_name).where(
                OperationalRank.organization_id == organization_id,
                OperationalRank.rank_code == member.rank,
            )
        )
        if not name:
            return None
        await self.history.ensure_titles_seeded(organization_id)
        title = await self.history._title_by_key(organization_id, title_key(name)[:150])
        if title is None or title.is_retired:
            return None
        return str(title.id)

    async def _is_untouched(self, person: HistoricalMember) -> bool:
        """Whether the record is still just what the departure started."""
        if (
            person.departure_revision_number is None
            or person.publication_level != PublicationLevel.DRAFT
            or person.revision_number != person.departure_revision_number
        ):
            return False
        # Sending a record for clearance writes to its change history without
        # raising the revision number.
        entries = await self.db.scalar(
            select(func.count())
            .select_from(HistoryRevision)
            .where(
                HistoryRevision.organization_id == person.organization_id,
                HistoryRevision.record_type == RECORD_MEMBER,
                HistoryRevision.record_id == person.id,
            )
            .with_for_update()
        )
        if int(entries or 0) > person.departure_revision_number:
            return False
        relation = await self.db.scalar(
            select(HistoricalMemberRelation.id)
            .where(
                HistoricalMemberRelation.organization_id == person.organization_id,
                or_(
                    HistoricalMemberRelation.member_id == person.id,
                    HistoricalMemberRelation.related_member_id == person.id,
                ),
            )
            .limit(1)
            .with_for_update()
        )
        return relation is None and not await self.history.is_tagged(person)
