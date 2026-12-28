"""Who may see a restricted event, applied to every read in a member's request.

An event marked ``is_restricted`` is seen only by its audience (owner
decisions, 2026-12-19, recorded in the restricted-audience events plan):

1. anyone holding ``events.manage``, and the event's organizer or alternate
   organizer, always;
2. otherwise, a member removed from this date (``member_removed``) never;
3. otherwise, a current holder of one of the event's positions (``position``);
4. otherwise, a member added to this date by name (``member_added``).

Everyone else gets nothing: the event is absent from lists, calendars, counts
and joins, and a request for it by id finds no row, the same answer as for an
event that does not exist.

**Why a session-wide filter and not a clause at each query.** About fifty
modules select from ``events``. A restricted event that one of them forgets to
filter is a board meeting on a member's dashboard, and nothing would notice.
So the rule is attached once, as ``with_loader_criteria`` on every ORM
statement a member's session executes: a query nobody touched is filtered by
default, and a read that must see past the audience (a busy block for a booked
room, the conflict check, a member's own attendance history) says so with
``execution_options(include_restricted_events=True)``. Failing closed is the
only safe direction for a visibility rule.

The viewer is a context variable set by ``get_current_user``. An MCP connection
sets one in ``bind_principal``. Code that runs with no viewer (scheduled
tasks, webhooks, the public pages) is not filtered here; the public and outbound readers apply ``public_event_clause`` themselves
so a restricted event never leaves the department.
"""

from __future__ import annotations

import contextvars
from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from sqlalchemy import ColumnElement, Select, and_, event, exists, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session, aliased, with_loader_criteria

from app.models.analytics import AnalyticsEvent
from app.models.attendance_waiver import AttendanceWaiverRequest
from app.models.document import Document, DocumentFolder
from app.models.event import (
    AudienceEntryKind,
    Event,
    EventAudienceEntry,
    EventRSVP,
    MinutesPublishTarget,
    RSVPStatus,
)
from app.models.meeting import Meeting, MeetingActionItem, MeetingAttendee
from app.models.minute import (
    ActionItem,
    MeetingMinutes,
    MinutesAttachment,
    MinutesClosedSession,
    MinutesElectionResult,
    MinutesPublicCopy,
    MinutesRevision,
    MinutesSignature,
    MinutesSuggestion,
    Motion,
)
from app.models.training import CourseCohortClass
from app.models.user import Position, User, user_positions
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

EVENT_MANAGER_PERMISSION = "events.manage"
#: Execution option that lets one statement see past the audience rule.
INCLUDE_RESTRICTED = "include_restricted_events"


class EventViewer:
    """The member whose request is running, as the audience rule needs them."""

    __slots__ = ("user_id", "sees_all", "suspended")

    def __init__(self, user_id: str, sees_all: bool, suspended: bool = False) -> None:
        self.user_id = user_id
        self.sees_all = sees_all
        self.suspended = suspended

    def runs(self, evt: Any) -> bool:
        """Whether they answer for ``evt``: ``can_manage_organizers`` in
        event_organizer_service, from what was settled at sign-in. A suspended
        organizer keeps the name on the event but none of the authority.
        """
        if self.sees_all:
            return True
        organizers = {
            str(member)
            for member in (evt.organizer_id, evt.alternate_organizer_id)
            if member
        }
        return not self.suspended and self.user_id in organizers


_viewer: contextvars.ContextVar[Optional[EventViewer]] = contextvars.ContextVar(
    "event_audience_viewer", default=None
)


def viewer_for(user: Any) -> EventViewer:
    """The ``EventViewer`` for a loaded ``User``.

    Whether they manage events is settled now, while ``user`` is freshly
    loaded: work the request starts (a notice sent after the response) runs
    in a copy of this context, by when ``user`` may be expired or detached
    from a session that rolled back, and reading its positions then raises.
    """
    # Imported here: app.api.dependencies imports this module.
    from app.api.dependencies import user_has_permission
    from app.services.suspension_policy import is_suspended

    return EventViewer(
        user_id=str(user.id),
        sees_all=bool(user_has_permission(user, EVENT_MANAGER_PERMISSION)),
        suspended=is_suspended(user),
    )


def set_event_viewer(user: Any) -> contextvars.Token[Optional[EventViewer]]:
    """Apply the audience rule for *user* to the rest of this request."""
    return set_viewer(viewer_for(user))


def set_viewer(viewer: EventViewer) -> contextvars.Token[Optional[EventViewer]]:
    return _viewer.set(viewer)


def clear_event_viewer() -> None:
    """Drop any viewer left in this context before a new one authenticates.

    Authentication reads the member on its own session, and a viewer kept
    from an earlier resolution in the same context would filter those reads
    by a member object bound to a session that has since closed.
    """
    _viewer.set(None)


def reset_event_viewer(token: contextvars.Token[Optional[EventViewer]]) -> None:
    _viewer.reset(token)


def audience_clause(entity: Any, user_id: Any) -> ColumnElement[bool]:
    """``entity`` (``Event`` or an alias of it) is visible to ``user_id``,
    a member's id or a column holding one.

    Mirrors the numbered order in the module docstring; event managers never
    reach this clause.
    """
    entries = EventAudienceEntry
    removed = exists().where(
        entries.event_id == entity.id,
        entries.kind == AudienceEntryKind.MEMBER_REMOVED.value,
        entries.user_id == user_id,
    )
    added = exists().where(
        entries.event_id == entity.id,
        entries.kind == AudienceEntryKind.MEMBER_ADDED.value,
        entries.user_id == user_id,
    )
    by_position = exists().where(
        entries.event_id == entity.id,
        entries.kind == AudienceEntryKind.POSITION.value,
        entries.position_id == user_positions.c.position_id,
        user_positions.c.user_id == user_id,
    )
    return or_(
        entity.is_restricted.is_(False),
        entity.organizer_id == user_id,
        entity.alternate_organizer_id == user_id,
        and_(~removed, or_(by_position, added)),
    )


def linked_event_visible(event_id: Any, user_id: str) -> ColumnElement[bool]:
    """A row linked to ``event_id`` (or to none) that ``user_id`` may see."""
    linked = aliased(Event)
    return or_(
        event_id.is_(None),
        exists().where(linked.id == event_id, audience_clause(linked, user_id)),
    )


def rsvp_holds_seat(
    *, locking: bool = False, ignoring_positions: Sequence[str] = ()
) -> ColumnElement[bool]:
    """An RSVP whose member is in its event's audience, so its seats count
    against the cap.

    A member who leaves a restricted meeting's audience (out of office, or
    removed from the date) can no longer open the event to give their seat
    back, and promotion already passes them over. Their Going row stays as
    the record of their answer, but holding a seat it cannot use kept the
    next member of the audience on the waitlist for it. Every seat count
    goes through this, so admission, promotion and the capacity shown agree.

    ``locking`` makes each check a locking read, for a count that decides
    admission. A locking clause on the outer count does not reach a nested
    subquery, which would otherwise answer from the transaction's first
    snapshot and miss an audience change committed since (pitfall #27).

    ``ignoring_positions`` asks whether the seat would count without those
    positions' invitations: whether a member who just took them up held it
    already.
    """
    # Spelled out rather than built from audience_clause: that clause nests
    # its EXISTS checks inside the event's, and SQLAlchemy correlates a
    # subquery only to the SELECT directly around it. The RSVP's user_id
    # would then be read from a fresh, uncorrelated event_rsvps in each
    # check, matching any RSVP holder instead of this one.
    #
    # The event is read as a plain table, not an ORM alias: a seat count is a
    # fact about the room, whoever is asking, and the session's audience rule
    # filters every ORM Event alias by the viewer. Under a viewer outside the
    # audience (an organizer who just handed the meeting over) the check
    # would find no event, and the host's seat would go uncounted.
    member = EventRSVP.user_id
    entries = EventAudienceEntry
    linked = Event.__table__.alias()

    def any_row(*criteria: Any) -> Any:
        check = select(literal(1)).where(*criteria).correlate(EventRSVP)
        if locking:
            check = check.with_for_update(read=True)
        return check.exists()

    open_or_hosted = any_row(
        linked.c.id == EventRSVP.event_id,
        or_(
            linked.c.is_restricted.is_(False),
            linked.c.organizer_id == member,
            linked.c.alternate_organizer_id == member,
        ),
    )

    def listed(kind: AudienceEntryKind) -> Any:
        return any_row(
            entries.event_id == EventRSVP.event_id,
            entries.kind == kind.value,
            entries.user_id == member,
        )

    by_position = any_row(
        entries.event_id == EventRSVP.event_id,
        entries.kind == AudienceEntryKind.POSITION.value,
        entries.position_id == user_positions.c.position_id,
        user_positions.c.user_id == member,
        *(
            [entries.position_id.not_in(list(ignoring_positions))]
            if ignoring_positions
            else []
        ),
    )
    return or_(
        open_or_hosted,
        and_(
            ~listed(AudienceEntryKind.MEMBER_REMOVED),
            or_(by_position, listed(AudienceEntryKind.MEMBER_ADDED)),
        ),
    )


def linked_meeting_visible(meeting_id: Any, user_id: str) -> ColumnElement[bool]:
    """Minutes linked to ``meeting_id`` (or to none) whose meeting record
    ``user_id`` may see: minutes can name the meeting and not the event."""
    meeting = aliased(Meeting)
    return or_(
        meeting_id.is_(None),
        exists().where(
            meeting.id == meeting_id,
            linked_event_visible(meeting.event_id, user_id),
        ),
    )


def linked_minutes_visible(minutes_id: Any, user_id: str) -> ColumnElement[bool]:
    """A row of the minutes ``minutes_id`` that ``user_id`` may see."""
    minutes = aliased(MeetingMinutes)
    return exists().where(
        minutes.id == minutes_id,
        linked_event_visible(minutes.event_id, user_id),
        linked_meeting_visible(minutes.meeting_id, user_id),
    )


def public_minutes_clause(minutes_id: Any) -> ColumnElement[bool]:
    """Minutes ``minutes_id`` are not linked, directly or through their
    meeting record, to a restricted event: the anonymous public page has no
    viewer for the session rule to act on."""
    minutes = aliased(MeetingMinutes)
    direct, via_event = aliased(Event), aliased(Event)
    meeting = aliased(Meeting)
    restricted = or_(
        exists().where(direct.id == minutes.event_id, direct.is_restricted.is_(True)),
        exists().where(
            meeting.id == minutes.meeting_id,
            via_event.id == meeting.event_id,
            via_event.is_restricted.is_(True),
        ),
    )
    return ~exists().where(minutes.id == minutes_id, restricted)


#: Where each ``MinutesPublishTarget`` lets a restricted meeting's published
#: minutes be read beyond its audience.
LIBRARY, PUBLIC = "library", "public"
PUBLISH_PLACES: dict[str, frozenset[str]] = {
    MinutesPublishTarget.NONE.value: frozenset(),
    MinutesPublishTarget.LIBRARY.value: frozenset({LIBRARY}),
    MinutesPublishTarget.PUBLIC.value: frozenset({PUBLIC}),
    MinutesPublishTarget.BOTH.value: frozenset({LIBRARY, PUBLIC}),
}


def publish_places(events: Sequence[Any]) -> frozenset[str]:
    """Where minutes belonging to every one of ``events`` (their restricted
    events) may be read beyond the audience. Minutes can belong to two
    meetings, a direct event and a meeting record's, and then only a place
    both open counts: one meeting's choice cannot publish the other's."""
    places = frozenset({LIBRARY, PUBLIC})
    for evt in events:
        places &= PUBLISH_PLACES.get(evt.minutes_publish_target, frozenset())
    return places


#: The targets that keep each place closed to everyone outside the audience.
_CLOSED_TO = {
    place: tuple(t for t, places in PUBLISH_PLACES.items() if place not in places)
    for place in (LIBRARY, PUBLIC)
}


def _published_beyond_audience(
    minutes_id: Any, closed: Sequence[str]
) -> ColumnElement[bool]:
    minutes = MeetingMinutes.__table__.alias()
    meeting = Meeting.__table__.alias()
    direct, via_meeting = Event.__table__.alias(), Event.__table__.alias()
    holds_back = or_(
        exists().where(
            direct.c.id == minutes.c.event_id,
            direct.c.is_restricted.is_(True),
            direct.c.minutes_publish_target.in_(closed),
        ),
        exists().where(
            meeting.c.id == minutes.c.meeting_id,
            via_meeting.c.id == meeting.c.event_id,
            via_meeting.c.is_restricted.is_(True),
            via_meeting.c.minutes_publish_target.in_(closed),
        ),
    )
    return exists().where(minutes.c.id == minutes_id, ~holds_back)


def minutes_open_in_library(minutes_id: Any) -> ColumnElement[bool]:
    """Minutes ``minutes_id`` exist and their library copy may be read by any
    member: no restricted event they belong to, directly or through their
    meeting record, keeps the library closed. Minutes of no restricted event
    qualify.

    Only the published copy is opened by this: the minutes themselves, their
    revisions and closed sessions stay with the audience. Read at every read,
    so a meeting switched back to ``none`` takes its copy down at once.

    Bare tables, as in :func:`not_from_restricted_event`: under a viewer the
    session rule would hide the very event and minutes this checks. And no
    place argument: inside a ``with_loader_criteria`` lambda SQLAlchemy wraps
    the values passed to a call to track them, so a Python test on one would
    not see the value.
    """
    return _published_beyond_audience(minutes_id, _CLOSED_TO[LIBRARY])


def minutes_open_on_public_page(minutes_id: Any) -> ColumnElement[bool]:
    """As :func:`minutes_open_in_library`, for the public minutes page."""
    return _published_beyond_audience(minutes_id, _CLOSED_TO[PUBLIC])


#: Rows read on their own that carry a meeting record's or a set of minutes'
#: deliberation: action items, attendance, motions, revisions, signatures,
#: closed-session notes and the published copies.
_MEETING_CHILDREN = (MeetingAttendee, MeetingActionItem)
_MINUTES_CHILDREN = (
    ActionItem,
    MinutesAttachment,
    MinutesClosedSession,
    MinutesElectionResult,
    MinutesPublicCopy,
    MinutesRevision,
    MinutesSignature,
    MinutesSuggestion,
    Motion,
)
#: Rows that carry a restricted event's details and know it only by their
#: own ``event_id``: the rule above follows the first three, and a cohort's
#: class is masked by its reader. Every one is ``SET NULL`` when the event is
#: deleted, which would leave it readable by anyone, so
#: ``EventAudienceService.refuse_orphaning`` probes each before a restricted
#: event is deleted. A model hidden or masked by its event_id joins here.
EVENT_LINKED = (Meeting, MeetingMinutes, AttendanceWaiverRequest, CourseCohortClass)
MINUTES_SOURCE = "meeting_minutes"
#: DocumentsService.ensure_event_folder names an event's attachment folder
#: ``event-<event id>``.
EVENT_FOLDER_PREFIX = "event-"


def hidden_event_folder(slug: Any, user_id: str) -> ColumnElement[bool]:
    """The folder with ``slug`` holds attachments of a restricted event
    ``user_id`` may not see. Matched on the event's primary key, so the
    check is an index lookup, not a scan of the events."""
    # The bare table, not an ORM alias: the session rule would otherwise
    # filter this very lookup down to the events the viewer may see, and a
    # hidden event would never be found to hide its folder.
    # And "exists, but not visibly" rather than NOT of the audience clause:
    # that clause compares nullable organizer columns, so its negation is
    # NULL, not true, for a member who is neither organizer.
    linked, visible = Event.__table__.alias(), Event.__table__.alias()
    event_id = func.substr(slug, len(EVENT_FOLDER_PREFIX) + 1)
    return and_(
        slug.like(
            like_pattern(EVENT_FOLDER_PREFIX, prefix=True), escape=LIKE_ESCAPE_CHAR
        ),
        exists().where(linked.c.id == event_id),
        ~exists().where(visible.c.id == event_id, audience_clause(visible.c, user_id)),
    )


def in_hidden_event_folder(folder_id: Any, user_id: str) -> ColumnElement[bool]:
    """A document filed in a folder :func:`hidden_event_folder` hides."""
    # The bare table, as in hidden_event_folder: an ORM alias would carry the
    # folder's own visibility rule into this probe, which then asks for a
    # folder both hidden and visible and never finds one.
    folder = DocumentFolder.__table__.alias()
    return exists().where(
        folder.c.id == folder_id,
        folder.c.slug.isnot(None),
        hidden_event_folder(folder.c.slug, user_id),
    )


def not_from_restricted_event(event_id: Any) -> ColumnElement[bool]:
    """A row copied from event ``event_id`` (or from none) that may leave
    the department: the event is not restricted. The bare table, so a
    viewer's session rule cannot hide the very event being checked."""
    linked = Event.__table__.alias()
    return or_(
        event_id.is_(None),
        ~exists().where(linked.c.id == event_id, linked.c.is_restricted.is_(True)),
    )


def viewer_is_limited() -> bool:
    """Whether a viewer is set who may not see every event."""
    viewer = _viewer.get()
    return viewer is not None and not viewer.sees_all


def limited_viewer_id() -> Optional[str]:
    """The current viewer's member id, when they may not see every event."""
    viewer = _viewer.get()
    if viewer is None or viewer.sees_all:
        return None
    return str(viewer.user_id)


def hidden_from_viewer(event_id: Any, owner_id: Any = None) -> ColumnElement[bool]:
    """A row copied from event ``event_id`` that the current viewer may not
    see, for a reader that keeps the row (a member's hours or credit stand)
    and masks what it copied (the event's title). False with no viewer.

    ``owner_id`` is the member the row belongs to. A member always sees a
    restricted meeting in their own history, even after leaving its
    audience (owner decision, 2026-12-19), so their own row is never hidden.
    """
    viewer = _viewer.get()
    if viewer is None or viewer.sees_all:
        return literal(False)
    hidden = ~linked_event_visible(event_id, viewer.user_id)
    if owner_id is None:
        return hidden
    return and_(owner_id != str(viewer.user_id), hidden)


def public_event_clause(entity: Any = Event) -> ColumnElement[bool]:
    """Keep restricted events off every anonymous or outbound reader: the
    public calendar and site, the lobby display, iCal feeds and calendar sync.
    """
    unrestricted: ColumnElement[bool] = entity.is_restricted.is_(False)
    return unrestricted


def audience_fields(evt: Any) -> dict[str, list[str]]:
    """The audience lists of ``evt`` for a response, or nothing when they
    were not loaded: reading an unloaded relationship in async code raises.

    Who a private meeting was opened to, and above all who was left out of it
    by name, is for whoever runs it. Anyone else gets nothing, even when they
    are in the audience themselves. Asked of the request's viewer rather than
    a ``User``: a response is often built after a rollback expired that row.
    """
    viewer = _viewer.get()
    if viewer is None or not viewer.runs(evt):
        return {}
    if "audience_entries" in sa_inspect(evt).unloaded:
        return {}
    by_kind: dict[str, list[str]] = {k.value: [] for k in AudienceEntryKind}
    for entry in evt.audience_entries:
        ref = (
            entry.position_id
            if entry.kind == AudienceEntryKind.POSITION.value
            else entry.user_id
        )
        if ref is not None:
            by_kind.setdefault(entry.kind, []).append(str(ref))
    return {
        "audience_position_ids": by_kind[AudienceEntryKind.POSITION.value],
        "audience_added_member_ids": by_kind[AudienceEntryKind.MEMBER_ADDED.value],
        "audience_removed_member_ids": by_kind[AudienceEntryKind.MEMBER_REMOVED.value],
    }


#: What a member outside the audience is told a restricted booking is.
PRIVATE_MEETING_TITLE = "Private meeting"


def booking_title(evt: Any) -> str:
    """The title to show for ``evt`` where it was loaded past the rule, such
    as a room conflict: outsiders learn only that the room is taken.

    A viewer who is not an event manager sees "Private meeting" for every
    restricted event, their own included; the alternative is a query per
    conflict for a message an organizer can read in their own calendar.
    """
    viewer = _viewer.get()
    if not getattr(evt, "is_restricted", False):
        return str(evt.title)
    if viewer is not None and viewer.sees_all:
        return str(evt.title)
    return PRIVATE_MEETING_TITLE


async def audit_title(
    db: AsyncSession, record: Event | Meeting | MeetingMinutes
) -> str:
    """The title to write to the audit log for an event, or for a meeting
    record or minutes belonging to one.

    ``audit.view`` is granted apart from ``events.manage``, so a reader of the
    log may be outside a private meeting's audience. The entry keeps the
    record's id, which leads anyone in the audience to the title. Masked for
    every writer, unlike ``booking_title``: what matters is who reads it.
    """
    if isinstance(record, (Meeting, MeetingMinutes)):
        links = [Event.id == record.event_id] if record.event_id else []
        if isinstance(record, MeetingMinutes) and record.meeting_id:
            links.append(
                Event.id.in_(
                    select(Meeting.event_id).where(Meeting.id == record.meeting_id)
                )
            )
        restricted = bool(links) and (
            await db.scalar(
                select(Event.id)
                .where(
                    or_(*links),
                    Event.organization_id == record.organization_id,
                    Event.is_restricted.is_(True),
                )
                .limit(1)
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
            is not None
        )
    else:
        restricted = bool(getattr(record, "is_restricted", False))
    return PRIVATE_MEETING_TITLE if restricted else str(record.title)


#: A room-conflict message names at most this many events.
_CONFLICTS_SHOWN = 3


def conflict_titles(events: Any) -> str:
    """``"A", "B"`` for a room-conflict message, restricted titles masked."""
    return ", ".join(f'"{booking_title(e)}"' for e in list(events)[:_CONFLICTS_SHOWN])


@event.listens_for(Session, "do_orm_execute")
def _apply_audience_rule(state: ORMExecuteState) -> None:
    if not (state.is_select or state.is_update or state.is_delete):
        return
    if state.execution_options.get(INCLUDE_RESTRICTED, False):
        return
    viewer = _viewer.get()
    if viewer is None or viewer.sees_all:
        return
    user_id = viewer.user_id
    state.statement = state.statement.options(
        with_loader_criteria(
            Event,
            lambda cls: audience_clause(cls, user_id),
            include_aliases=True,
        ),
        # A meeting record or minutes copied from a restricted event carry
        # its title, date, agenda and attendees, and are read on their own
        # (/meetings, /minutes-records), never through the event: each
        # follows the event it is linked to.
        with_loader_criteria(
            Meeting,
            lambda cls: linked_event_visible(cls.event_id, user_id),
            include_aliases=True,
        ),
        with_loader_criteria(
            MeetingMinutes,
            lambda cls: and_(
                linked_event_visible(cls.event_id, user_id),
                linked_meeting_visible(cls.meeting_id, user_id),
            ),
            include_aliases=True,
        ),
        *(
            with_loader_criteria(
                child,
                lambda cls: linked_meeting_visible(cls.meeting_id, user_id),
                include_aliases=True,
            )
            for child in _MEETING_CHILDREN
        ),
        *(
            with_loader_criteria(
                child,
                lambda cls: linked_minutes_visible(cls.minutes_id, user_id),
                include_aliases=True,
            )
            for child in _MINUTES_CHILDREN
        ),
        # A request to be excused keeps the session's title and date.
        with_loader_criteria(
            AttendanceWaiverRequest,
            lambda cls: linked_event_visible(cls.event_id, user_id),
            include_aliases=True,
        ),
        # Check-in analytics name the event and the member who scanned in,
        # which is the attendance an outsider may not read.
        with_loader_criteria(
            AnalyticsEvent,
            lambda cls: linked_event_visible(cls.event_id, user_id),
            include_aliases=True,
        ),
        # An event's attachment folder is named after it and holds its
        # files: the folder and everything filed in it follow the event.
        with_loader_criteria(
            DocumentFolder,
            lambda cls: or_(
                cls.slug.is_(None), ~hidden_event_folder(cls.slug, user_id)
            ),
            include_aliases=True,
        ),
        # The library copy of published minutes is a Document pointing back
        # at them by source_id. A restricted meeting that publishes its
        # minutes to the library opens this copy, and only it, to everyone.
        with_loader_criteria(
            Document,
            lambda cls: and_(
                or_(
                    cls.source_type.is_(None),
                    cls.source_type != MINUTES_SOURCE,
                    linked_minutes_visible(cls.source_id, user_id),
                    minutes_open_in_library(cls.source_id),
                ),
                ~in_hidden_event_folder(cls.folder_id, user_id),
            ),
            include_aliases=True,
        ),
    )


# A member who takes up a position becomes the audience of every private
# meeting it is invited to, and an old Going answer of theirs counts as a seat
# again (rsvp_holds_seat); one who gives a position up leaves those meetings
# and frees their seat. Positions change on many paths, none of which knows
# about meetings, so the flush notes which positions changed hands, the way
# app/models/member_position_term keeps the position history.
#
# The flush notes them, with the meetings they reach as the request sees
# them, and locks nothing. It runs inside whatever the caller has already
# locked (the administrator check's member rows and continuity lock), and a
# meeting lock taken there inverts the order an RSVP takes (meeting, then
# RSVP, then the member's profile), which deadlocks. Its plain reads answer
# from the request's first snapshot, so they are only candidates: the meetings
# are found again and settled after the commit, in a transaction of its own
# that locks each one first
# (EventService.settle_seats_after_position_changes): a returning answer keeps
# its seat when it fits and otherwise waits behind those confirmed since; a
# freed seat goes to the next in line.
_POSITIONS_BEFORE = "event_audience_positions_before_flush"
POSITIONS_GAINED = "event_audience_positions_gained"
POSITIONS_LOST = "event_audience_positions_lost"
SEATS_RETURNING_BEFORE = "event_audience_seats_returning_before_change"
SEATS_FREED_BEFORE = "event_audience_seats_freed_before_change"


def _position_changes(
    session: Session,
) -> tuple[set[tuple[str, str]], set[tuple[str, str]]]:
    gained: set[tuple[str, str]] = set()
    lost: set[tuple[str, str]] = set()
    for obj in list(session.new) + list(session.dirty):
        if isinstance(obj, User):
            history = sa_inspect(obj).attrs.positions.history
            pairs = [(obj, p, True) for p in history.added]
            pairs += [(obj, p, False) for p in history.deleted]
        elif isinstance(obj, Position):
            history = sa_inspect(obj).attrs.users.history
            pairs = [(m, obj, True) for m in history.added]
            pairs += [(m, obj, False) for m in history.deleted]
        else:
            continue
        for member, position, added in pairs:
            if member is None or position is None:
                continue
            if member.id is None or position.id is None:
                continue
            (gained if added else lost).add((str(member.id), str(position.id)))
    return gained, lost


def answers_reached(
    user_id: str, position_id: str, *, departing: bool
) -> Select[str, str, str]:
    """Going answers, on open capped private meetings, of a member gaining or
    giving up a position those meetings are invited by.

    A draft is left out only for a departure, whose freed seat is filled with
    a notice about a meeting nobody can open yet. A returning seat is settled
    on a draft too: publishing does not recount the roster.
    """
    query = (
        select(EventRSVP.id, EventRSVP.event_id, Event.organization_id)
        .join(Event, Event.id == EventRSVP.event_id)
        .where(
            EventRSVP.user_id == user_id,
            EventRSVP.status == RSVPStatus.GOING,
            EventRSVP.checked_in.is_not(True),
            # A volunteer with no guests takes no seat to give back.
            or_(EventRSVP.is_volunteer.is_not(True), EventRSVP.guest_count > 0),
            Event.is_restricted.is_(True),
            Event.is_cancelled.is_not(True),
            Event.attendance_finalized_at.is_(None),
            Event.max_attendees > 0,
            Event.end_datetime > datetime.now(timezone.utc),
            exists().where(
                EventAudienceEntry.event_id == Event.id,
                EventAudienceEntry.kind == AudienceEntryKind.POSITION.value,
                EventAudienceEntry.position_id == position_id,
            ),
        )
        .execution_options(**{INCLUDE_RESTRICTED: True})
    )
    if departing:
        query = query.where(Event.is_draft.is_not(True))
    return query


def meetings_inviting_position(position_id: str) -> Select[str, str]:
    """Open, capped, published private meetings a position is invited to.

    Read before a position is deleted: its invitations go with it, and the
    seats they held are given out once the deletion commits.
    """
    return (
        select(Event.id, Event.organization_id)
        .where(
            Event.is_restricted.is_(True),
            Event.is_cancelled.is_not(True),
            Event.is_draft.is_not(True),
            Event.attendance_finalized_at.is_(None),
            Event.max_attendees > 0,
            Event.end_datetime > datetime.now(timezone.utc),
            exists().where(
                EventAudienceEntry.event_id == Event.id,
                EventAudienceEntry.kind == AudienceEntryKind.POSITION.value,
                EventAudienceEntry.position_id == position_id,
            ),
        )
        .execution_options(**{INCLUDE_RESTRICTED: True})
    )


@event.listens_for(Session, "before_flush")
def _note_positions_before_flush(
    session: Session, flush_context: Any, instances: Any
) -> None:
    gained, lost = _position_changes(session)
    if not gained and not lost:
        return
    # Plain reads, which lock nothing: the meetings the change reaches as the
    # request sees them before it. Settling unions them with a fresh read
    # after the commit and recounts each under its lock, so a stale answer
    # here costs a read there, never a wrong seat.
    connection = session.connection()
    returning: set[tuple[str, str, str]] = set()
    freed: set[tuple[str, str]] = set()
    for changes, departing in ((gained, False), (lost, True)):
        for user_id, position_id in changes:
            query = answers_reached(user_id, position_id, departing=departing)
            for rsvp_id, event_id, organization_id in connection.execute(query):
                if departing:
                    freed.add((str(event_id), str(organization_id)))
                else:
                    returning.add((str(rsvp_id), str(event_id), str(organization_id)))
    session.info[_POSITIONS_BEFORE] = (gained, lost, returning, freed)


@event.listens_for(Session, "after_flush")
def _note_positions_flushed(session: Session, flush_context: Any) -> None:
    noted = session.info.pop(_POSITIONS_BEFORE, None)
    if not noted:
        return
    gained, lost, returning, freed = noted
    session.info.setdefault(POSITIONS_GAINED, set()).update(gained)
    session.info.setdefault(POSITIONS_LOST, set()).update(lost)
    session.info.setdefault(SEATS_RETURNING_BEFORE, set()).update(returning)
    session.info.setdefault(SEATS_FREED_BEFORE, set()).update(freed)


@event.listens_for(Session, "after_soft_rollback")
def _forget_noted_positions(session: Session, previous_transaction: Any) -> None:
    # A rolled-back position change moved no seat.
    for key in (
        POSITIONS_GAINED,
        POSITIONS_LOST,
        SEATS_RETURNING_BEFORE,
        SEATS_FREED_BEFORE,
        _POSITIONS_BEFORE,
    ):
        session.info.pop(key, None)
