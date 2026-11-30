"""Which events are public, and the upcoming ones.

One definition for every anonymous reader: the public calendar endpoint
(``GET /api/v1/events/public-calendar``) and the department's public website
(``app/api/public/site.py``). An event is public by its type; there is no
per-event switch, so a draft or cancelled event of a public type is held back
here and nowhere else.
"""

from datetime import datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventType

#: The event types a member of the public may see.
PUBLIC_EVENT_TYPES: tuple[EventType, ...] = (
    EventType.PUBLIC_EDUCATION,
    EventType.FUNDRAISER,
    EventType.CEREMONY,
    EventType.SOCIAL,
)

PUBLIC_EVENTS_LIMIT = 50


async def upcoming_public_events(
    db: AsyncSession, organization_id: str, limit: int = PUBLIC_EVENTS_LIMIT
) -> list[Event]:
    """The department's public events that have not started yet, soonest
    first. Drafts and cancelled events are never included."""
    result = await db.execute(
        select(Event)
        .where(
            Event.organization_id == str(organization_id),
            Event.event_type.in_([kind.value for kind in PUBLIC_EVENT_TYPES]),
            Event.start_datetime >= datetime.now(timezone.utc),
            Event.is_cancelled.is_(False),
            or_(Event.is_draft.is_(False), Event.is_draft.is_(None)),
        )
        .order_by(Event.start_datetime.asc())
        .limit(limit)
    )
    return list(result.scalars().all())
