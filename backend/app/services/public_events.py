"""Which events are public, and the upcoming ones.

One definition for every anonymous reader: the public calendar endpoint
(``GET /api/v1/events/public-calendar``), the department's public website
(``app/api/public/site.py``) and the public portal API
(``GET /api/public/v1/events/public``). An event is public by its type; there
is no per-event switch, so a draft or cancelled event of a public type is held
back here and nowhere else.
"""

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.event_audience import public_event_clause
from app.models.event import Event, EventType
from app.models.event_request import EventRequest
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

#: The event types a member of the public may see.
PUBLIC_EVENT_TYPES: tuple[EventType, ...] = (
    EventType.PUBLIC_EDUCATION,
    EventType.FUNDRAISER,
    EventType.CEREMONY,
    EventType.SOCIAL,
)

PUBLIC_EVENTS_LIMIT = 50
PUBLIC_OUTREACH_TITLE = "Community outreach event"
_REQUEST_DESCRIPTION_PREFIX = "Public outreach event request from "


@dataclass(frozen=True)
class PublicEvent:
    id: str
    title: str
    description: str | None
    event_type: EventType
    start_datetime: datetime
    end_datetime: datetime
    location: str | None
    location_details: str | None


def private_outreach_event() -> ColumnElement[bool]:
    # Scheduling copies intake into the members' calendar. Protect that copy
    # even if the request was later re-linked or the generated event duplicated.
    linked_request = (
        select(EventRequest.id)
        .where(
            EventRequest.event_id == Event.id,
            EventRequest.organization_id == Event.organization_id,
        )
        .exists()
    )
    return or_(
        linked_request,
        Event.description.like(
            like_pattern(_REQUEST_DESCRIPTION_PREFIX, prefix=True),
            escape=LIKE_ESCAPE_CHAR,
        ),
    )


def _place(event: Event) -> str | None:
    """Where the event is, as the public reads it.

    The event form stores a place picked from the department's locations in
    ``location_id`` and clears the free-text ``location``, which is only the
    "Other" box. Reading the free text alone published no place at all for an
    open house at a station. The picked location's name wins, as on the
    department calendar feed.
    """
    if event.location_obj is not None:
        return event.location_obj.name
    return event.location


async def upcoming_public_events(
    db: AsyncSession,
    organization_id: str,
    limit: int = PUBLIC_EVENTS_LIMIT,
    offset: int = 0,
) -> list[PublicEvent]:
    """The department's public events that have not ended yet, soonest
    first. Drafts and cancelled events are never included. An event stays
    listed while it is on, so an open house does not leave the website the
    moment its doors open."""
    result = await db.execute(
        select(Event, private_outreach_event().label("private_outreach"))
        .where(
            Event.organization_id == str(organization_id),
            Event.event_type.in_([kind.value for kind in PUBLIC_EVENT_TYPES]),
            Event.end_datetime >= datetime.now(timezone.utc),
            Event.is_cancelled.is_(False),
            or_(Event.is_draft.is_(False), Event.is_draft.is_(None)),
            public_event_clause(),
        )
        .order_by(Event.start_datetime.asc(), Event.id.asc())
        .offset(offset)
        .limit(limit)
        .options(selectinload(Event.location_obj))
    )
    return [
        PublicEvent(
            id=event.id,
            title=PUBLIC_OUTREACH_TITLE if private else event.title,
            description=None if private else event.description,
            event_type=event.event_type,
            start_datetime=event.start_datetime,
            end_datetime=event.end_datetime,
            location=None if private else _place(event),
            location_details=None if private else event.location_details,
        )
        for event, private in result
    ]
