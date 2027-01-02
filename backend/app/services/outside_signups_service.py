"""Event sign-ups from another application's database.

Their upcoming events are matched to the department's own (``outside_event_
match``), and each member's answer is then recorded through the same service a
member's own RSVP goes through, so a full event, a passed deadline or a private
audience is respected. Past events are left alone: a sign-up is not attendance.
"""

import hashlib
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.historical_import import ImportedRecordKind, ImportedSourceRecord
from app.models.outside_database import (
    OutsideConflictReason,
    OutsideDatabasePull,
    OutsideEventLink,
    OutsideEventLinkStatus,
    OutsidePullKind,
    OutsideSourceRow,
)
from app.schemas.event import RSVPCreate
from app.schemas.outside_signups import EventDecision, SignupsMapping
from app.services import historical_import_engine as engine
from app.services import shift_history_import_engine as shift_engine
from app.services.event_service import EventService
from app.services.integration_services.outside_database import (
    PULL_TIMEOUT_SECONDS,
    ConnectionSettings,
    Join,
    OutsideDatabase,
    OutsideDatabaseError,
    open_outside_database,
    text_value,
)
from app.services.outside_conflict_service import Conflict, OutsideConflictService
from app.services.outside_event_match import (
    OurEvent,
    SourceEvent,
    as_utc,
    match_event,
)
from app.services.outside_hours_mapping import (
    MEMBER_FIELDS,
    kind_key,
    read_moment,
    source_row_id,
)
from app.services.outside_pull_service import OutsidePullService
from app.services.shift_history_import_service import ShiftHistoryImportService
from app.utils.org_scoping import assert_in_org

LINKED = OutsideEventLinkStatus.LINKED.value
UNDECIDED = OutsideEventLinkStatus.UNDECIDED.value
LEFT_OUT = OutsideEventLinkStatus.LEFT_OUT.value

ANSWER_LABEL = {
    RSVPStatus.GOING.value: "Going",
    RSVPStatus.MAYBE.value: "Maybe",
    RSVPStatus.NOT_GOING.value: "Not going",
    RSVPStatus.WAITLISTED.value: "On the waiting list",
}

_MAX_NAMES = 50
_MAX_CHOICES = 300
# A withdrawn sign-up has no contents to fingerprint.
_WITHDRAWN = "withdrawn"
_LONG_AGO = datetime.min.replace(tzinfo=timezone.utc)


@dataclass(frozen=True)
class Signup:
    source_id: str
    event_id: str
    # ``engine.FIELDS``-style member values.
    member: dict[str, str]
    answer: str
    content_hash: str


@dataclass(frozen=True)
class SignupReading:
    events: Sequence[SourceEvent]
    signups: Sequence[Signup]
    # Every sign-up id there, past events' included, to tell a withdrawn one.
    # One whose answer is left out is not here: that is a way to withdraw.
    present: frozenset[str]
    ignored: int
    new_answers: dict[str, int]


@dataclass
class _Outcome:
    new: int = 0
    known: int = 0
    already_here: int = 0
    differs: int = 0
    changed: int = 0
    unknown: Counter[str] = field(default_factory=Counter)
    refused: Counter[str] = field(default_factory=Counter)
    conflicts: list[Conflict] = field(default_factory=list)


@dataclass(frozen=True)
class _Recorded:
    """A sign-up that came over before, and the answer here now."""

    content_hash: str
    event_id: str
    member_id: str
    answer: str
    title: str
    starts_at: datetime

    @property
    def upcoming(self) -> bool:
        return bool(self.event_id) and self.starts_at > datetime.now(timezone.utc)


async def read_signups(
    database: OutsideDatabase,
    mapping: SignupsMapping,
    tz: ZoneInfo,
    now: datetime,
    timeout: int = PULL_TIMEOUT_SECONDS,
) -> SignupReading:
    """Their upcoming events, and who signed up for them."""
    columns = {
        "key": mapping.event_key,
        "title": mapping.event_title_column,
        "start": mapping.event_start_column,
    }
    if mapping.event_date_column:
        columns["date"] = mapping.event_date_column
    found, utc = await database.rows(
        mapping.event_table, columns, limit=engine.MAX_IMPORT_ROWS + 1, timeout=timeout
    )
    _require_within_limit(len(found), mapping.event_table)
    events = [e for row in found if (e := _source_event(row, mapping, tz, utc))]
    upcoming = {e.id: e for e in events if e.starts_at > now}

    people = {
        name: column
        for name in MEMBER_FIELDS
        if (column := getattr(mapping, name)) is not None
    }
    columns = {"event": mapping.event_column}
    if mapping.id_column:
        columns["id"] = mapping.id_column
    if mapping.answer_column:
        columns["answer"] = mapping.answer_column
    join: Optional[Join] = None
    if mapping.link_column and mapping.member_table and mapping.member_key:
        columns["member_link"] = mapping.link_column
        join = Join(
            table=mapping.member_table,
            key=mapping.member_key,
            column=mapping.link_column,
            columns=people,
        )
    else:
        columns.update(people)
    rows, _ = await database.rows(
        mapping.table,
        columns,
        join=join,
        limit=engine.MAX_IMPORT_ROWS + 1,
        timeout=timeout,
    )
    _require_within_limit(len(rows), mapping.table)

    answers = {kind_key(value): answer for value, answer in mapping.answers.items()}
    seen: set[str] = set()
    withdrawn: set[str] = set()
    signups: dict[str, Signup] = {}
    ignored = 0
    new_answers: Counter[str] = Counter()
    for row in rows:
        event_id = text_value(row["event"]).strip()
        member = {name: text_value(row.get(name)).strip() for name in people}
        who = text_value(row.get("member_link")).strip() or "|".join(member.values())
        own_id = text_value(row.get("id")).strip() or f"{event_id}:{who}"
        source_id = source_row_id(mapping.table, own_id)
        if source_id in seen:
            raise OutsideDatabaseError(
                f"{mapping.table} holds {own_id[:40]} more than once, so its "
                "sign-ups cannot be told apart. Choose the column that holds "
                "each sign-up's own ID."
            )
        seen.add(source_id)
        if event_id not in upcoming:
            continue
        answer = RSVPStatus.GOING.value
        if mapping.answer_column:
            written = text_value(row.get("answer")).strip()
            meaning = answers.get(kind_key(written))
            if meaning is None:
                new_answers[written or "(blank)"] += 1
                continue
            if meaning == "ignore":
                ignored += 1
                withdrawn.add(source_id)
                continue
            answer = meaning
        signups[source_id] = Signup(
            source_id=source_id,
            event_id=event_id,
            member=member,
            answer=answer,
            content_hash=_signup_hash(event_id, who, answer),
        )
    return SignupReading(
        events=sorted(upcoming.values(), key=lambda e: (e.starts_at, e.id)),
        signups=list(signups.values()),
        present=frozenset(seen - withdrawn),
        ignored=ignored,
        new_answers=dict(new_answers.most_common(_MAX_NAMES)),
    )


def _require_within_limit(rows: int, table: str) -> None:
    if rows > engine.MAX_IMPORT_ROWS:
        raise OutsideDatabaseError(
            f"{table} holds more than {engine.MAX_IMPORT_ROWS:,} rows, which is "
            "the most one pull can read. Ask whoever runs that database for a "
            "view with only the recent rows, and choose it instead."
        )


def _signup_hash(event_id: str, who: str, answer: str) -> str:
    return hashlib.sha256(f"{event_id}\n{who}\n{answer}".encode()).hexdigest()


def _source_event(
    row: dict[str, Any], mapping: SignupsMapping, tz: ZoneInfo, utc: frozenset[str]
) -> Optional[SourceEvent]:
    key = text_value(row.get("key")).strip()
    if not key:
        return None
    try:
        start = read_moment(
            row.get("start"), utc=mapping.times_in == "utc" or "start" in utc, tz=tz
        )
        day = read_moment(row.get("date"), utc=False, tz=tz)
    except (ValueError, OverflowError):
        return None
    on = (start.day if start else None) or (day.day if day else None)
    if start is None or start.clock is None or on is None:
        return None
    return SourceEvent(
        id=key[:100],
        title=text_value(row.get("title")).strip()[:255] or "(no name)",
        starts_at=datetime.combine(on, start.clock, tz).astimezone(timezone.utc),
        ends_at=None,
    )


class OutsideSignupsService(OutsidePullService):
    kind = OutsidePullKind.SIGNUPS

    def __init__(self, db: AsyncSession) -> None:
        super().__init__(db)
        self.shift_imports = ShiftHistoryImportService(db)

    # ------------------------------------------------------------------
    # The department's events
    # ------------------------------------------------------------------

    async def _our_events(self, organization_id: str) -> list[Event]:
        """Upcoming events a sign-up could be for.

        Restricted ones are passed over: their names are for their audience,
        and whoever runs this integration may not be in it.
        """
        found = await self.db.execute(
            select(Event)
            .where(
                Event.organization_id == str(organization_id),
                Event.start_datetime > datetime.now(timezone.utc) - timedelta(hours=1),
                Event.is_cancelled.is_(False),
                Event.is_draft.isnot(True),
                Event.is_restricted.is_(False),
            )
            .order_by(Event.start_datetime, Event.id)
        )
        return list(found.scalars().all())

    async def _links(self, pull: OutsideDatabasePull) -> dict[str, OutsideEventLink]:
        found = await self.db.execute(
            select(OutsideEventLink).where(
                OutsideEventLink.pull_id == pull.id,
                OutsideEventLink.organization_id == pull.organization_id,
            )
        )
        return {link.source_event_id: link for link in found.scalars().all()}

    async def _matched(
        self,
        organization_id: str,
        pull: Optional[OutsideDatabasePull],
        read: SignupReading,
        ours: Sequence[Event],
    ) -> list[OutsideEventLink]:
        """A link for each of their upcoming events. New ones are not added to
        the session, so a preview can throw them away."""
        tz = await self.timezone(organization_id)
        known = await self._links(pull) if pull else {}
        available = {e.id for e in ours}
        options = [OurEvent(e.id, e.title, e.start_datetime) for e in ours]
        taken = {
            link.event_id
            for link in known.values()
            if link.status == LINKED and link.event_id
        }
        counts = Counter(s.event_id for s in read.signups)
        links: list[OutsideEventLink] = []
        for event in read.events:
            link = known.get(event.id)
            if link is None:
                link = OutsideEventLink(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    pull_id=pull.id if pull else None,
                    source_event_id=event.id,
                    status=UNDECIDED,
                    decided=False,
                )
            link.title = event.title
            link.starts_at = event.starts_at
            link.signups = counts[event.id]
            # The event was deleted or called off since.
            if link.status == LINKED and link.event_id not in available:
                link.status, link.event_id, link.decided = UNDECIDED, None, False
            match = match_event(event, options, tz, frozenset(taken))
            if link.status == UNDECIDED:
                if match.clear:
                    link.status, link.event_id = LINKED, match.clear
                    taken.add(match.clear)
            link.suggestions = list(match.suggestions)
            links.append(link)
        return links

    def _event_views(
        self, links: Sequence[OutsideEventLink], ours: Sequence[Event]
    ) -> list[dict[str, Any]]:
        by_id = {e.id: _choice(e) for e in ours}
        return [
            {
                "source_event_id": link.source_event_id,
                "title": link.title,
                "starts_at": as_utc(link.starts_at),
                "signups": link.signups,
                "status": link.status,
                "decided": bool(link.decided),
                "event": by_id.get(link.event_id or ""),
                "suggestions": [
                    by_id[event_id]
                    for event_id in (link.suggestions or [])
                    if event_id in by_id
                ],
            }
            for link in links
        ]

    # ------------------------------------------------------------------
    # Set-up and decisions
    # ------------------------------------------------------------------

    async def view(self, pull: OutsideDatabasePull) -> dict[str, Any]:
        """``SignupsPullView``."""
        last = pull.last_result if isinstance(pull.last_result, dict) else {}
        ours = await self._our_events(pull.organization_id)
        now = datetime.now(timezone.utc)
        links = sorted(
            (
                link
                for link in (await self._links(pull)).values()
                if as_utc(link.starts_at) > now
            ),
            key=lambda link: (as_utc(link.starts_at), link.source_event_id),
        )
        return {
            "source_system": pull.source_system,
            "mapping": pull.mapping,
            "locked": await self.is_locked(pull),
            "nightly": bool(pull.nightly),
            "pulled_once": bool(last.get("counts")),
            "last_run_at": pull.last_run_at,
            "last_error": pull.last_error,
            "last_counts": last.get("counts"),
            "events": self._event_views(links, ours),
            "event_choices": [_choice(e) for e in ours[:_MAX_CHOICES]],
        }

    async def may_go_nightly(self, pull: OutsideDatabasePull) -> None:
        last = pull.last_result if isinstance(pull.last_result, dict) else {}
        if not last.get("counts"):
            raise ValueError(
                "Bring the sign-ups over once yourself before turning nightly "
                "pulls on"
            )

    async def decide(
        self, organization_id: str, user_id: str, decision: EventDecision
    ) -> OutsideDatabasePull:
        """Say which Logbook event theirs is. Takes effect at the next pull."""
        pull = await self.get(organization_id, for_update=True)
        link = (await self._links(pull)).get(decision.source_event_id) if pull else None
        if pull is None or link is None:
            raise ValueError("That event is no longer there. Reload the page.")
        if decision.event_id:
            await assert_in_org(self.db, Event, decision.event_id, organization_id)
            if decision.event_id not in {
                e.id for e in await self._our_events(organization_id)
            }:
                raise ValueError("Choose one of the department's upcoming events")
        link.event_id = decision.event_id
        link.decided = bool(decision.event_id or decision.left_out)
        link.decided_by = str(user_id) if link.decided else None
        link.status = (
            LINKED
            if decision.event_id
            else LEFT_OUT if decision.left_out else UNDECIDED
        )
        await self.db.commit()
        await self.db.refresh(pull)
        return pull

    # ------------------------------------------------------------------
    # Comparing and recording
    # ------------------------------------------------------------------

    async def preview(
        self, organization_id: str, read: SignupReading
    ) -> dict[str, Any]:
        """``SignupsReading``: what a pull would do. Stores nothing."""
        pull = await self.get(organization_id)
        ours = await self._our_events(organization_id)
        with self.db.no_autoflush:
            links = await self._matched(organization_id, pull, read, ours)
            states = Counter(link.status for link in links)
            outcome, missing = await self._record(
                organization_id, pull, links, read, write=False
            )
            answer = {
                "counts": _counts(read, states, outcome, missing),
                "events": self._event_views(links, ours),
            }
        # Links already stored were brought up to date in memory only.
        await self.db.rollback()
        return answer

    async def store(
        self,
        organization_id: str,
        mapping: SignupsMapping,
        read: SignupReading,
    ) -> dict[str, Any]:
        """Match the events and record the sign-ups of those that match.

        Each sign-up is recorded and entered in the ledger one at a time. A
        run that stops halfway is finished by the next one: a member whose
        answer is already here is entered, not answered for again.
        """
        pull = await self.get(organization_id, for_update=True)
        if pull is None or pull.mapping != mapping.model_dump(mode="json"):
            raise ValueError("The set-up changed while the rows were read. Try again.")
        ours = await self._our_events(organization_id)
        links = await self._matched(organization_id, pull, read, ours)
        # Worked out now: recording an answer can roll back, which expires these.
        states = Counter(link.status for link in links)
        views = self._event_views(links, ours)
        self.db.add_all(links)
        await self.db.commit()
        try:
            outcome, missing = await self._record(
                organization_id, pull, links, read, write=True
            )
        except IntegrityError as exc:
            await self.db.rollback()
            raise ValueError(
                "Another pull recorded some of these sign-ups at the same time. "
                "Try again."
            ) from exc
        pull = await self.get(organization_id, for_update=True)
        if pull is None:
            raise ValueError("The set-up was removed while the rows were read.")
        await OutsideConflictService(self.db).sync(pull, outcome.conflicts)
        counts = _counts(read, states, outcome, missing)
        pull.last_run_at = datetime.now(timezone.utc)
        pull.last_error = None
        pull.last_result = {"counts": counts}
        await self.db.commit()
        logger.info(
            "Outside sign-ups pull for org {}: {} events, {} new sign-ups",
            organization_id,
            counts["events"],
            counts["new_signups"],
        )
        return {"counts": counts, "events": views}

    async def _ledger(self, pull: OutsideDatabasePull) -> dict[str, _Recorded]:
        found = await self.db.execute(
            select(
                OutsideSourceRow.source_id,
                OutsideSourceRow.content_hash,
                EventRSVP.event_id,
                EventRSVP.user_id,
                EventRSVP.status,
                Event.title,
                Event.start_datetime,
            )
            .join(ImportedSourceRecord, self.ledger_join(pull))
            .outerjoin(
                EventRSVP,
                and_(
                    EventRSVP.id == ImportedSourceRecord.record_id,
                    EventRSVP.organization_id == pull.organization_id,
                ),
            )
            .outerjoin(Event, Event.id == EventRSVP.event_id)
            .where(OutsideSourceRow.pull_id == pull.id)
        )
        return {
            source_id: _Recorded(
                content_hash=digest,
                event_id=event_id or "",
                member_id=member_id or "",
                answer=RSVPStatus(answer).value if answer else "",
                title=title or "",
                starts_at=as_utc(starts) if starts else _LONG_AGO,
            )
            for source_id, digest, event_id, member_id, answer, title, starts in (
                found.all()
            )
        }

    async def _record(
        self,
        organization_id: str,
        pull: Optional[OutsideDatabasePull],
        links: Sequence[OutsideEventLink],
        read: SignupReading,
        *,
        write: bool,
    ) -> tuple[_Outcome, int]:
        """Record each new sign-up, or only count them."""
        # Plain values: recording an answer commits, which expires the rows.
        event_of = {
            link.source_event_id: link.event_id
            for link in links
            if link.status == LINKED and link.event_id
        }
        ledger = await self._ledger(pull) if pull else {}
        pull_id = pull.id if pull else ""
        source_system = pull.source_system if pull else ""
        answers = await self._answers(organization_id, set(event_of.values()))
        directory = await self.shift_imports.member_directory(organization_id)
        saved = await self.shift_imports.saved_member_mappings(organization_id)
        people: dict[str, Optional[str]] = {}
        names = {member.id: member.display_name for member in directory}
        tz = await self.timezone(organization_id)
        outcome = _Outcome()
        targets = {
            link.event_id: (link.title, as_utc(link.starts_at))
            for link in links
            if link.event_id
        }
        for signup in read.signups:
            before = ledger.get(signup.source_id)
            if before is not None:
                outcome.known += 1
                changed = before.content_hash != signup.content_hash
                outcome.changed += changed
                # Only theirs moving is a difference: a member who has since
                # answered again here has already decided.
                if (
                    changed
                    and before.upcoming
                    and not _same_answer(before.answer, signup.answer)
                ):
                    outcome.conflicts.append(
                        _conflict(
                            signup.source_id,
                            OutsideConflictReason.CHANGED,
                            signup.content_hash,
                            before,
                            signup.answer,
                            names,
                            tz,
                        )
                    )
                continue
            event_id = event_of.get(signup.event_id)
            if event_id is None:
                continue
            identity = shift_engine.identity_from_values(signup.member)
            if identity.key not in people:
                people[identity.key] = (
                    shift_engine.resolve_member(
                        identity, directory, saved.get(identity.key)
                    ).user_id
                    if identity.has_any
                    else None
                )
            member_id = people[identity.key]
            if member_id is None:
                outcome.unknown[
                    identity.display_name
                    or identity.membership_number
                    or identity.email
                    or "(no name)"
                ] += 1
                continue
            existing = answers.get((event_id, member_id))
            if existing is not None and not _same_answer(existing[1], signup.answer):
                outcome.differs += 1
                title, starts_at = targets[event_id]
                outcome.conflicts.append(
                    _conflict(
                        signup.source_id,
                        OutsideConflictReason.ANSWER_DIFFERS,
                        signup.content_hash,
                        _Recorded(
                            content_hash="",
                            event_id=event_id,
                            member_id=member_id,
                            answer=existing[1],
                            title=title,
                            starts_at=starts_at,
                        ),
                        signup.answer,
                        names,
                        tz,
                    )
                )
                continue
            if not write:
                outcome.already_here += existing is not None
                outcome.new += existing is None
                continue
            if existing is not None:
                rsvp_id = existing[0]
                outcome.already_here += 1
            else:
                rsvp, refusal = await EventService(self.db).create_or_update_rsvp(
                    event_id,
                    member_id,
                    RSVPCreate(status=signup.answer),
                    organization_id,
                )
                if rsvp is None:
                    # Nothing was written; end the locks the checks took.
                    await self.db.rollback()
                    outcome.refused[refusal or "Not accepted"] += 1
                    continue
                rsvp_id = rsvp.id
                answers[event_id, member_id] = (rsvp_id, signup.answer)
                outcome.new += 1
            await self._enter(
                organization_id, pull_id, source_system, signup, str(rsvp_id)
            )
        withdrawn = [
            (source_id, before)
            for source_id, before in ledger.items()
            if before.upcoming and source_id not in read.present
        ]
        outcome.conflicts += [
            _conflict(
                source_id,
                OutsideConflictReason.GONE,
                _WITHDRAWN,
                before,
                RSVPStatus.NOT_GOING.value,
                names,
                tz,
            )
            for source_id, before in withdrawn
            if before.answer != RSVPStatus.NOT_GOING.value
        ]
        missing = len(withdrawn)
        return outcome, missing

    async def _answers(
        self, organization_id: str, event_ids: set[str]
    ) -> dict[tuple[str, str], tuple[str, str]]:
        if not event_ids:
            return {}
        found = await self.db.execute(
            select(
                EventRSVP.event_id, EventRSVP.user_id, EventRSVP.id, EventRSVP.status
            ).where(
                EventRSVP.organization_id == str(organization_id),
                EventRSVP.event_id.in_(event_ids),
            )
        )
        return {
            (event_id, member_id): (rsvp_id, RSVPStatus(answer).value)
            for event_id, member_id, rsvp_id, answer in found.all()
        }

    async def _enter(
        self,
        organization_id: str,
        pull_id: str,
        source_system: str,
        signup: Signup,
        rsvp_id: str,
    ) -> None:
        stored = (
            await self.db.execute(
                select(OutsideSourceRow).where(
                    OutsideSourceRow.pull_id == pull_id,
                    OutsideSourceRow.organization_id == str(organization_id),
                    OutsideSourceRow.source_id == signup.source_id,
                )
            )
        ).scalar_one_or_none()
        if stored is None:
            self.db.add(
                OutsideSourceRow(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    pull_id=pull_id,
                    source_id=signup.source_id,
                    content_hash=signup.content_hash,
                )
            )
        else:
            stored.content_hash = signup.content_hash
        self.db.add(
            ImportedSourceRecord(
                id=generate_uuid(),
                organization_id=str(organization_id),
                source_system=source_system,
                source_id=signup.source_id,
                record_kind=ImportedRecordKind.EVENT_RSVP.value,
                record_id=rsvp_id,
            )
        )
        await self.db.commit()

    # ------------------------------------------------------------------
    # Nightly
    # ------------------------------------------------------------------

    async def run_nightly(
        self, organization_id: str, conn: ConnectionSettings, timeout: int
    ) -> Optional[dict[str, int]]:
        """Tonight's pull. None when nightly pulls are off. Safe to run twice:
        the ledger leaves out every sign-up recorded before."""
        pull = await self.get(organization_id)
        if pull is None or not pull.nightly:
            return None
        mapping = SignupsMapping.model_validate(pull.mapping)
        # Nothing is written in their name, but the pull is theirs to run.
        await self.writer(pull)
        tz = await self.timezone(organization_id)
        # The other server can be slow; hold no transaction open meanwhile.
        await self.db.rollback()
        async with open_outside_database(conn) as database:
            read = await read_signups(
                database, mapping, tz, datetime.now(timezone.utc), timeout
            )
        counts = (await self.store(organization_id, mapping, read))["counts"]
        kept = ("events", "events_undecided", "answer_differs", "changed", "missing")
        return {
            "written": counts["new_signups"],
            **{key: counts[key] for key in kept},
        }


def _conflict(
    source_id: str,
    reason: OutsideConflictReason,
    content_hash: str,
    here: _Recorded,
    there: str,
    names: dict[str, str],
    tz: ZoneInfo,
) -> Conflict:
    gone = reason == OutsideConflictReason.GONE
    return Conflict(
        source_id=source_id,
        reason=reason,
        content_hash=content_hash,
        person=names.get(here.member_id, ""),
        title=here.title,
        on_date=here.starts_at.astimezone(tz).date(),
        theirs={} if gone else {"Answer": ANSWER_LABEL[there]},
        ours={"Answer": ANSWER_LABEL[here.answer]},
        answer={
            "event_id": here.event_id,
            "member_id": here.member_id,
            "status": there,
        },
    )


def _same_answer(here: str, there: str) -> bool:
    # A full event puts someone who is going on its waiting list.
    return here == there or (
        here == RSVPStatus.WAITLISTED.value and there == RSVPStatus.GOING.value
    )


def _choice(event: Event) -> dict[str, Any]:
    return {
        "id": event.id,
        "title": event.title,
        "starts_at": as_utc(event.start_datetime),
    }


def _counts(
    read: SignupReading,
    states: Counter[str],
    outcome: _Outcome,
    missing: int,
) -> dict[str, Any]:
    """``SignupsPullCounts``, as a dict for the JSON column."""
    return {
        "events": states.total(),
        "events_linked": states[LINKED],
        "events_undecided": states[UNDECIDED],
        "new_signups": outcome.new,
        "known_signups": outcome.known,
        "already_here": outcome.already_here,
        "answer_differs": outcome.differs,
        "changed": outcome.changed,
        "missing": missing,
        "ignored": read.ignored,
        "unknown_members": [
            name for name, _ in outcome.unknown.most_common(_MAX_NAMES)
        ],
        "unknown_member_count": len(outcome.unknown),
        "new_answers": read.new_answers,
        "refused": dict(outcome.refused),
    }
