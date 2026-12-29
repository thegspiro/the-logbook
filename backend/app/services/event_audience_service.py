"""Writes the audience of a restricted event and settles how it is attended.

The read side, who may see an event, lives in ``app/core/event_audience.py``.
This module owns the rows that rule reads (``event_audience_entries``) and the
two attendance fields that decide whether a room is booked.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Iterable, Optional, Sequence

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.event_audience import INCLUDE_RESTRICTED, audience_clause
from app.models.event import (
    AttendanceMode,
    AudienceEntryKind,
    Event,
    EventAudienceEntry,
)
from app.models.user import Position, User, user_positions
from app.utils.org_scoping import assert_all_in_org

#: The request fields that carry an audience, by the entry kind they write.
AUDIENCE_REQUEST_FIELDS: dict[str, AudienceEntryKind] = {
    "audience_position_ids": AudienceEntryKind.POSITION,
    "audience_added_member_ids": AudienceEntryKind.MEMBER_ADDED,
    "audience_removed_member_ids": AudienceEntryKind.MEMBER_REMOVED,
}


_OPPOSITES = {
    AudienceEntryKind.MEMBER_ADDED: AudienceEntryKind.MEMBER_REMOVED,
    AudienceEntryKind.MEMBER_REMOVED: AudienceEntryKind.MEMBER_ADDED,
}


def pop_audience(data: dict[str, Any]) -> dict[AudienceEntryKind, list[str]]:
    """Take the audience lists out of a request dict, which is then safe to
    spread into ``Event(**data)``. A list that was not sent is left out of the
    result, so an edit can tell "leave alone" from "clear".
    """
    lists: dict[AudienceEntryKind, list[str]] = {}
    for field, kind in AUDIENCE_REQUEST_FIELDS.items():
        if field not in data:
            continue
        value = data.pop(field)
        if value is None:
            continue
        lists[kind] = [str(v) for v in value]
    return lists


def settle_attendance_mode(
    mode: Optional[str], location_id: Any, location: Any
) -> None:
    """Refuse a virtual meeting that books a room.

    The point of a virtual meeting (owner decision, 2026-12-19) is that it
    reserves no room, so outsiders see nothing at all; a room on it would
    quietly put a busy block back on the room's calendar.
    """
    if mode == AttendanceMode.VIRTUAL.value and (location_id or location):
        raise ValueError(
            "A virtual meeting does not book a room. Choose hybrid to use both."
        )


#: Why a restricted event takes no volunteer signups.
SIGNUPS_REFUSAL = (
    "A restricted event cannot take volunteer signups: its signup sheet "
    "would be on the schedule every member sees."
)
APPLICANT_LINKS_REFUSAL = (
    "Prospective members are linked to this event, so it cannot be made "
    "private: their records name it for every applicant reviewer."
)
NOT_IN_AUDIENCE = "That member is not in this meeting's audience. Add them to it first."
MINUTES_PUBLISH_REFUSAL = (
    "These are a private meeting's minutes, and the meeting keeps them with "
    'its audience. To publish them, choose where under "When final minutes '
    'are approved, publish to" on the meeting.'
)


def refuse_planned_signups(is_restricted: Any, staffing_roles: Any) -> None:
    """Refuse a restricted event that plans a volunteer signup sheet.

    The sheet is a shift on the schedule, open to every member and carrying
    the event's title, time and place in its notes, so it would show a
    restricted meeting to everyone outside its audience.
    """
    if is_restricted and staffing_roles:
        raise ValueError(SIGNUPS_REFUSAL)


def link_for_mode(mode: Optional[str], link: Optional[str]) -> Optional[str]:
    """An in-person event keeps no meeting link."""
    if mode == AttendanceMode.IN_PERSON.value:
        return None
    return link


ORPHANING_REFUSAL = (
    "This private meeting still has a meeting record, minutes, attendance "
    "waiver requests or attached files. Deleting it would make them visible to the whole department. "
    "Cancel the meeting instead, or remove those first."
)


class EventAudienceService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def validate(
        self,
        lists: dict[AudienceEntryKind, list[str]],
        organization_id: Any,
    ) -> None:
        """Every position and member named belongs to this department (XC-1).

        Reports only that something was invalid, never which id, so it cannot
        be used to probe another organization.
        """
        await assert_all_in_org(
            self.db,
            Position,
            lists.get(AudienceEntryKind.POSITION),
            organization_id,
            label="position",
        )
        members = [
            *lists.get(AudienceEntryKind.MEMBER_ADDED, []),
            *lists.get(AudienceEntryKind.MEMBER_REMOVED, []),
        ]
        await assert_all_in_org(self.db, User, members, organization_id, label="member")

    async def replace(
        self,
        events: Sequence[Event],
        lists: dict[AudienceEntryKind, list[str]],
        organization_id: Any,
        actor_id: Any,
    ) -> None:
        """Replace, on each event, the kinds present in ``lists``.

        Kinds left out of ``lists`` are untouched. Callers validate first.
        The events must have ids (flushed).
        """
        if not events or not lists:
            return
        event_ids = [str(e.id) for e in events]
        await self.db.execute(
            delete(EventAudienceEntry)
            .where(EventAudienceEntry.event_id.in_(event_ids))
            .where(EventAudienceEntry.kind.in_([k.value for k in lists]))
            .execution_options(synchronize_session=False)
        )
        # Adding a member lifts a removal kept from an earlier save, and
        # removing one withdraws an addition: the latest choice wins, so no
        # member is ever both. The schema refuses both in one request.
        for kind, opposite in _OPPOSITES.items():
            if kind in lists and opposite not in lists and lists[kind]:
                await self.db.execute(
                    delete(EventAudienceEntry)
                    .where(EventAudienceEntry.event_id.in_(event_ids))
                    .where(EventAudienceEntry.kind == opposite.value)
                    .where(EventAudienceEntry.user_id.in_(lists[kind]))
                    .execution_options(synchronize_session=False)
                )
        for event_id in event_ids:
            for kind, refs in lists.items():
                self._add_rows(event_id, kind, refs, organization_id, actor_id)
        # The delete above bypassed the identity map; drop any loaded
        # collection so a response built next reads the rows just written.
        for evt in events:
            self.db.expire(evt, ["audience_entries"])

    async def copy_positions(
        self,
        source_event_id: Any,
        targets: Iterable[Event],
        organization_id: Any,
    ) -> None:
        """Give each target the positions of the source event.

        Positions carry along a series (an occurrence a rolling series adds,
        a duplicate); named additions and removals belong to the date they
        were made on (owner decision, 2026-12-19), so they do not.
        """
        rows = await self.db.execute(
            select(EventAudienceEntry.position_id, EventAudienceEntry.created_by)
            .where(EventAudienceEntry.event_id == str(source_event_id))
            .where(EventAudienceEntry.kind == AudienceEntryKind.POSITION.value)
        )
        positions = [(str(p), c) for p, c in rows.all() if p is not None]
        if not positions:
            return
        for target in targets:
            for position_id, created_by in positions:
                self._add_rows(
                    str(target.id),
                    AudienceEntryKind.POSITION,
                    [position_id],
                    organization_id,
                    created_by,
                )

    async def refuse_open_signups(self, events: Sequence[Event]) -> None:
        """Refuse restricting any of ``events`` while a signup sheet of its
        own, or of the request it was scheduled from, is still open."""
        # Local import: the staffing services import the event service.
        from app.services.event_request_service import get_live_staffing_shift
        from app.services.event_staffing_service import linked_request

        for event in events:
            if await get_live_staffing_shift(self.db, event) is not None:
                raise ValueError(SIGNUPS_REFUSAL)
            request = await linked_request(self.db, event)
            if (
                request is not None
                and await get_live_staffing_shift(self.db, request) is not None
            ):
                raise ValueError(SIGNUPS_REFUSAL)

    async def refuse_applicant_links(self, events: Sequence[Event]) -> None:
        """Refuse restricting any of ``events`` once an applicant is linked to
        it. Guest check-in copied the event's title onto the applicant's
        record and its event link, which applicant reviewers outside the
        audience read; a private meeting takes no guest applicants."""
        from app.models.membership_pipeline import ProspectEventLink

        ids = [str(e.id) for e in events]
        if not ids:
            return
        linked = (
            await self.db.execute(
                select(ProspectEventLink.id)
                .where(ProspectEventLink.event_id.in_(ids))
                .limit(1)
                # A locking read under the event lock guest check-in also
                # takes: a plain one answers from the request's first
                # snapshot and can miss a link committed since (pitfall #27).
                .with_for_update(read=True)
            )
        ).first()
        if linked is not None:
            raise ValueError(APPLICANT_LINKS_REFUSAL)

    async def restricted_event_of_minutes(self, minutes: Any) -> Optional[Event]:
        """A restricted event *minutes* belong to, directly or through their
        meeting record, or None when they belong to no restricted one."""
        events = await self.restricted_events_of_minutes(minutes)
        return events[0] if events else None

    async def restricted_events_of_minutes(self, minutes: Any) -> list[Event]:
        """Every restricted event *minutes* belong to, directly or through
        their meeting record.

        Minutes can name one event and a meeting record of another. The
        session-wide rule hides them from anyone outside either audience, so
        a sender with no viewer must keep to the members of all of them.
        """
        from app.core.event_audience import INCLUDE_RESTRICTED
        from app.models.meeting import Meeting

        event_ids = [minutes.event_id] if minutes.event_id else []
        if minutes.meeting_id:
            event_ids += (
                (
                    await self.db.execute(
                        select(Meeting.event_id)
                        .where(Meeting.id == str(minutes.meeting_id))
                        .execution_options(**{INCLUDE_RESTRICTED: True})
                    )
                )
                .scalars()
                .all()
            )
        ids = sorted({str(e) for e in event_ids if e})
        if not ids:
            return []
        return list(
            (
                await self.db.execute(
                    select(Event)
                    .where(Event.id.in_(ids), Event.is_restricted.is_(True))
                    .order_by(Event.id)
                    .execution_options(**{INCLUDE_RESTRICTED: True})
                )
            )
            .scalars()
            .all()
        )

    async def refuse_orphaning(self, events: Sequence[Event]) -> None:
        """Refuse to delete a restricted event that still has a meeting
        record, minutes, a waiver request or an attachment folder linked to it.

        Those links are ``SET NULL`` on delete (and the folder is found by
        its ``event-<id>`` slug), so once the event is gone nothing marks the
        records as restricted any more: the meeting record and minutes would
        read as any other meeting's, their library and public copies would be
        served, and the folder would become an ordinary one. Cancelling keeps
        the event, and with it the restriction.
        """
        from app.core.event_audience import (
            EVENT_FOLDER_PREFIX,
            EVENT_LINKED,
            INCLUDE_RESTRICTED,
        )
        from app.models.document import DocumentFolder

        ids = [str(e.id) for e in events if e.is_restricted]
        if not ids:
            return
        probes = [
            *(select(m.id).where(m.event_id.in_(ids)) for m in EVENT_LINKED),
            select(DocumentFolder.id).where(
                DocumentFolder.slug.in_([f"{EVENT_FOLDER_PREFIX}{i}" for i in ids])
            ),
        ]
        for probe in probes:
            found = await self.db.execute(
                probe.limit(1).execution_options(**{INCLUDE_RESTRICTED: True})
            )
            if found.first() is not None:
                raise ValueError(ORPHANING_REFUSAL)

    async def member_ids(
        self, event: Event, *, locking: bool = False
    ) -> Optional[set[str]]:
        """The members a restricted ``event`` is for, or None when it is not
        restricted.

        Reminders and notices go to the audience alone (owner decision,
        2026-12-19). They run in scheduled tasks with no viewer, so the
        session-wide visibility rule does not reach them and every sender
        has to intersect its own list with this one. It mirrors
        ``audience_clause``: the organizer and alternate always, holders of
        the event's positions and added members unless removed. Event
        managers see the event but are not its audience.

        ``locking`` reads the lists as they stand now rather than as the
        transaction's first snapshot saw them (pitfall #27), for a decision
        taken under the event's row lock.
        """
        if not event.is_restricted:
            return None
        entries_query = select(
            EventAudienceEntry.kind,
            EventAudienceEntry.position_id,
            EventAudienceEntry.user_id,
        ).where(EventAudienceEntry.event_id == str(event.id))
        if locking:
            entries_query = entries_query.with_for_update(read=True)
        rows = (await self.db.execute(entries_query)).all()
        position_ids = {
            str(r.position_id)
            for r in rows
            if r.kind == AudienceEntryKind.POSITION.value and r.position_id
        }
        added = {
            str(r.user_id)
            for r in rows
            if r.kind == AudienceEntryKind.MEMBER_ADDED.value and r.user_id
        }
        removed = {
            str(r.user_id)
            for r in rows
            if r.kind == AudienceEntryKind.MEMBER_REMOVED.value and r.user_id
        }
        holders: set[str] = set()
        if position_ids:
            holders_query = select(user_positions.c.user_id).where(
                user_positions.c.position_id.in_(position_ids)
            )
            holders = {
                str(uid)
                for uid in (
                    await self.db.execute(
                        holders_query.with_for_update(read=True)
                        if locking
                        else holders_query
                    )
                ).scalars()
            }
        audience = (holders | added) - removed
        for organizer in (event.organizer_id, event.alternate_organizer_id):
            if organizer:
                audience.add(str(organizer))
        return audience

    async def outside_audience(self, events: Sequence[Event], user_id: Any) -> set[str]:
        """The ids of the restricted ``events`` that ``user_id`` sees without
        being in their audience: an events manager, as a rule.

        Such a viewer answers no RSVP on them (``OUTSIDE_AUDIENCE_RSVP``),
        so screens withhold the controls. One query for the lot, read the
        way ``audience_clause`` decides who sees a meeting. Insiders are
        selected and subtracted rather than outsiders selected, because
        negating the clause yields NULL on a meeting with no alternate
        organizer and would drop that meeting.
        """
        restricted = {str(e.id) for e in events if e.is_restricted}
        if not restricted:
            return set()
        inside = await self.db.scalars(
            select(Event.id)
            .where(Event.id.in_(restricted))
            .where(audience_clause(Event, str(user_id)))
            .execution_options(**{INCLUDE_RESTRICTED: True})
        )
        return restricted - {str(event_id) for event_id in inside}

    async def keep_audience(self, event: Event, user_ids: Iterable[Any]) -> list[str]:
        """``user_ids`` in order, less anyone outside ``event``'s audience."""
        ids = [str(uid) for uid in user_ids]
        audience = await self.member_ids(event)
        if audience is None:
            return ids
        return [uid for uid in ids if uid in audience]

    def _add_rows(
        self,
        event_id: str,
        kind: AudienceEntryKind,
        refs: Iterable[str],
        organization_id: Any,
        actor_id: Any,
    ) -> None:
        for ref in dict.fromkeys(refs):
            self.db.add(
                EventAudienceEntry(
                    organization_id=str(organization_id),
                    event_id=event_id,
                    kind=kind.value,
                    position_id=ref if kind == AudienceEntryKind.POSITION else None,
                    user_id=None if kind == AudienceEntryKind.POSITION else ref,
                    created_by=str(actor_id) if actor_id else None,
                )
            )


class AudienceCheck:
    """Whether a member may be told about a meeting record or a set of
    minutes, for a sender with no viewer (a scheduled reminder or digest).

    The session-wide visibility rule only acts on a request's viewer, so a
    reminder about an action item from a restricted meeting would otherwise
    reach an assignee who has since left its audience. One instance serves a
    run: each record's restricted event and each event's audience are read
    once.
    """

    def __init__(self, db: AsyncSession):
        self._service = EventAudienceService(db)
        self._events: dict[tuple[str, str], list[Event]] = {}
        self._audiences: dict[str, Optional[set[str]]] = {}

    async def minutes(self, minutes: Any, user_id: Any) -> bool:
        key = ("minutes", str(minutes.id))
        if key not in self._events:
            self._events[key] = await self._service.restricted_events_of_minutes(
                minutes
            )
        return await self._allows(self._events[key], user_id)

    async def meeting(self, meeting_id: Any, user_id: Any) -> bool:
        if not meeting_id:
            return True
        key = ("meeting", str(meeting_id))
        if key not in self._events:
            self._events[key] = await self._service.restricted_events_of_minutes(
                SimpleNamespace(event_id=None, meeting_id=meeting_id)
            )
        return await self._allows(self._events[key], user_id)

    async def _allows(self, events: Sequence[Event], user_id: Any) -> bool:
        for event in events:
            key = str(event.id)
            if key not in self._audiences:
                self._audiences[key] = await self._service.member_ids(event)
            audience = self._audiences[key]
            if audience is not None and str(user_id) not in audience:
                return False
        return True


async def hidden_event_ids(db: AsyncSession, event_ids: Iterable[Any]) -> set[str]:
    """Those of ``event_ids`` the current viewer may not see, for a reader
    that keeps a row copied from an event (a cohort's class) and masks what
    it copied. Empty with no viewer, or for an events manager."""
    from app.core.event_audience import (
        INCLUDE_RESTRICTED,
        hidden_from_viewer,
        viewer_is_limited,
    )

    ids = sorted({str(e) for e in event_ids if e})
    if not ids or not viewer_is_limited():
        return set()
    rows = await db.execute(
        select(Event.id)
        .where(Event.id.in_(ids), hidden_from_viewer(Event.id))
        .execution_options(**{INCLUDE_RESTRICTED: True})
    )
    return {str(r) for r in rows.scalars()}


#: The fields a training record copies from the event that credited it and
#: that describe the meeting: its name, the code a session gave it, who led
#: it and what was noted. Hours, dates and status are the member's credit and
#: always show.
TRAINING_RECORD_MASKED_FIELDS = ("course_name", "course_code", "instructor", "notes")


async def masked_training_record_ids(
    db: AsyncSession, records: Iterable[Any]
) -> set[str]:
    """Ids of the training ``records`` credited by a restricted meeting the
    current viewer may not see, other than the viewer's own.

    The credit counts for every reader; a reader outside the meeting's
    audience is shown "Private meeting" in place of what the record copied
    from it (``mask_training_record``). A member always sees their own record
    whole, even after leaving the audience (owner decision, 2026-12-19).
    """
    from app.core.event_audience import limited_viewer_id

    viewer = limited_viewer_id()
    if viewer is None:
        return set()
    others = [r for r in records if r.source_event_id and str(r.user_id) != viewer]
    hidden = await hidden_event_ids(db, (r.source_event_id for r in others))
    return {str(r.id) for r in others if str(r.source_event_id) in hidden}


def mask_training_record(values: dict[str, Any]) -> dict[str, Any]:
    """``values`` (a record's fields, as a response holds them) with what the
    record copied from a hidden meeting replaced. A copy: the stored record
    keeps its name, and must, since a masked row is never written back."""
    from app.core.event_audience import PRIVATE_MEETING_TITLE

    masked = dict(values)
    for field in TRAINING_RECORD_MASKED_FIELDS:
        if field in masked:
            masked[field] = None
    if "course_name" in masked:
        masked["course_name"] = PRIVATE_MEETING_TITLE
    return masked
