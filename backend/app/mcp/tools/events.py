"""Events: what is on the calendar and who has responded."""

from typing import Any, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import permission_matches
from app.mcp.principal import McpPrincipal
from app.mcp.redaction import scrub_text
from app.mcp.registry import logbook_tool
from app.mcp.tools._common import (
    clamp_limit,
    clamp_offset,
    iso,
    member_names,
    org_uuid,
    page,
    parse_datetime,
    parse_uuid,
)
from app.models.event import AttendeeVisibility, Event
from app.models.user import Organization
from app.services.event_service import EventService, resolve_attendee_visibility

# Characters of an event's description or location details returned per
# call; a longer one is read in pieces through ``get_event_description``.
# Both columns are unbounded Text, so a page of events cannot be allowed to
# carry every word of them.
EVENT_TEXT_CHARS = 20_000
_EVENT_TEXT_FIELDS = ("description", "location_details")
# ``mandatory_membership_types`` is an unbounded JSON list of labels; a row
# carries at most this many, each cut to this length.
LABEL_LIST_ITEMS = 50
LABEL_CHARS = 200


def _labels(value: Any) -> tuple[Any, bool]:
    """A list of labels, scrubbed and bounded, and whether anything was cut."""
    if not isinstance(value, list):
        return value, False
    cut = len(value) > LABEL_LIST_ITEMS
    labels = []
    for entry in value[:LABEL_LIST_ITEMS]:
        if isinstance(entry, str):
            entry = scrub_text(entry)
            if len(entry) > LABEL_CHARS:
                entry = entry[:LABEL_CHARS]
                cut = True
        labels.append(entry)
    return labels, cut


def _clip(value: Any) -> tuple[Any, bool]:
    """``value`` scrubbed and cut to ``EVENT_TEXT_CHARS``, and whether cut."""
    if not isinstance(value, str):
        return value, False
    value = scrub_text(value)
    if len(value) <= EVENT_TEXT_CHARS:
        return value, False
    return value[:EVENT_TEXT_CHARS], True


def _chunk(text: str, offset: int) -> dict:
    text = scrub_text(text)
    piece = text[offset : offset + EVENT_TEXT_CHARS]
    body = {
        "content": piece,
        "content_offset": offset,
        "content_total_chars": len(text),
        "content_has_more": offset + len(piece) < len(text),
    }
    if body["content_has_more"]:
        body["next_content_offset"] = offset + len(piece)
    return body


def _event(event: Any, counts: Optional[dict] = None) -> dict:
    counts = counts or {}
    description, cut = _clip(event.description)
    location_details, location_cut = _clip(event.location_details)
    membership_types, membership_cut = _labels(event.mandatory_membership_types)
    return {
        "id": event.id,
        "title": event.title,
        "description": description,
        "description_truncated": cut,
        "event_type": iso(event.event_type),
        "custom_category": event.custom_category,
        # A picked location is stored by id, with no text of its own.
        "location": (event.location_obj.name if event.location_obj else event.location),
        "location_details": location_details,
        "location_details_truncated": location_cut,
        "location_id": event.location_id,
        "start_datetime": iso(event.start_datetime),
        "end_datetime": iso(event.end_datetime),
        "requires_rsvp": bool(event.requires_rsvp),
        "rsvp_deadline": iso(event.rsvp_deadline),
        "max_attendees": event.max_attendees,
        "is_mandatory": bool(event.is_mandatory),
        "mandatory_membership_types": membership_types,
        "mandatory_membership_types_truncated": membership_cut,
        "is_draft": bool(event.is_draft),
        "is_cancelled": bool(event.is_cancelled),
        "cancellation_reason": event.cancellation_reason,
        "is_recurring": bool(event.is_recurring),
        "rsvp_count": counts.get("rsvp_count"),
        "going_count": counts.get("going_count"),
        "waitlist_count": counts.get("waitlist_count"),
    }


def _may_see_drafts(principal: McpPrincipal) -> bool:
    """Whether this connection may read unpublished (draft) events.

    The HTTP API shows drafts to events.manage holders only. A member's OAuth
    connection carries that member's permissions and gets the same answer; a
    service key has no member behind it and is department-wide by design, as
    for every other tool it reaches.
    """
    if principal.member_permissions is None:
        return True
    return permission_matches("events.manage", set(principal.member_permissions))


def _visible_event(principal: McpPrincipal, event: Optional[Event]) -> Event:
    """The event, or "not found" for a missing one or a draft this caller may not see.

    The same answer for both, so a draft's id confirms nothing.
    """
    if event is None or (event.is_draft and not _may_see_drafts(principal)):
        raise ValueError("Event not found")
    return event


def register(server: Any) -> None:
    @logbook_tool(
        server, title="List events", permissions=("events.view", "events.manage")
    )
    async def list_events(
        db: AsyncSession,
        principal: McpPrincipal,
        start_after: Optional[str] = None,
        start_before: Optional[str] = None,
        event_type: Optional[str] = None,
        include_cancelled: bool = False,
        include_drafts: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> dict:
        """Events in a window, with RSVP and waitlist counts. ``start_after``
        and ``start_before`` are ISO-8601 date-times (UTC); omit both for the
        default of every non-cancelled published event. ``event_type`` is one
        of the department's event types (training, business_meeting, ...).
        A description or location details are cut at 20,000 characters
        (``description_truncated``, ``location_details_truncated``);
        ``get_event_description`` reads the rest."""
        limit = clamp_limit(limit)
        offset = clamp_offset(offset)
        rows = await EventService(db).list_events(
            org_uuid(principal),
            event_type=event_type or None,
            start_after=parse_datetime(start_after, "start_after"),
            start_before=parse_datetime(start_before, "start_before"),
            include_cancelled=include_cancelled,
            include_drafts=include_drafts and _may_see_drafts(principal),
            skip=offset,
            limit=limit,
        )
        items = [_event(row["event"], row) for row in rows]
        return page(items, None, limit, offset)

    @logbook_tool(
        server, title="Get event", permissions=("events.view", "events.manage")
    )
    async def get_event(
        db: AsyncSession, principal: McpPrincipal, event_id: str
    ) -> dict:
        """One event by id, with its description and location details (cut
        at 20,000 characters; ``get_event_description`` reads the rest) and
        RSVP settings."""
        # get_event answers (None, None) for an unknown or foreign id. The
        # RSVP roster is not read here, so it is not loaded.
        found, _ = await EventService(db).get_event(
            parse_uuid(event_id, "event_id"), org_uuid(principal), load_rsvps=False
        )
        event = _visible_event(principal, found)
        return _event(event)

    @logbook_tool(
        server,
        title="Read event description",
        permissions=("events.view", "events.manage"),
    )
    async def get_event_description(
        db: AsyncSession,
        principal: McpPrincipal,
        event_id: str,
        content_offset: int = 0,
        field: str = "description",
    ) -> dict:
        """An event's ``description`` or ``location_details`` (``field``),
        20,000 characters at a time. When ``content_has_more`` is true, call
        again with ``content_offset`` set to ``next_content_offset``."""
        if field not in _EVENT_TEXT_FIELDS:
            raise ValueError("field must be one of: " + ", ".join(_EVENT_TEXT_FIELDS))
        content_offset = clamp_offset(content_offset)
        found, _ = await EventService(db).get_event(
            parse_uuid(event_id, "event_id"), org_uuid(principal), load_rsvps=False
        )
        event = _visible_event(principal, found)
        body = _chunk(getattr(event, field) or "", content_offset)
        body.update({"event_id": event.id, "title": event.title, "field": field})
        return body

    @logbook_tool(
        server,
        title="List event attendees",
        permissions=("events.view", "events.manage"),
    )
    async def list_event_attendees(
        db: AsyncSession,
        principal: McpPrincipal,
        event_id: str,
        limit: int = 100,
        offset: int = 0,
    ) -> dict:
        """Who is going to an event: member id, name and response. Only
        ``going`` responses, and only when the event (or the department's
        default) shares its attendee list with members; otherwise the list
        is not available here."""
        limit = clamp_limit(limit)
        offset = clamp_offset(offset)
        event, rsvps = await EventService(db).list_event_attendees_for_member(
            event_id=parse_uuid(event_id, "event_id"),
            organization_id=org_uuid(principal),
            skip=offset,
            limit=limit,
        )
        if event is None:
            raise ValueError("Event not found")
        # The same gate the member-facing endpoint applies: a service key is
        # not an events manager, so a managers-only roster stays closed.
        org = await db.get(Organization, principal.organization_id)
        visibility = resolve_attendee_visibility(event, org.settings if org else None)
        if visibility != AttendeeVisibility.MEMBERS:
            raise ValueError(
                "The attendee list for this event is not shared with members"
            )
        names = await member_names(
            db, principal.organization_id, (r.user_id for r in rsvps)
        )
        # The same allowlist as EventAttendeeResponse, the member-facing
        # roster row: guest counts, response times and the check-in block
        # are organizer-only attendance detail and stay out.
        items = [
            {
                "member_id": r.user_id,
                "member_name": names.get(r.user_id),
                "status": iso(r.status),
            }
            for r in rsvps
        ]
        return page(items, None, limit, offset)
