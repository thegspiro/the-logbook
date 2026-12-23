"""Which events are public: the one rule the public calendar endpoint and the
department's public website both read (``app/services/public_events.py``)."""

from datetime import datetime, timedelta, timezone

import pytest

from app.api.v1.endpoints.events import get_public_calendar
from app.models.event import Event, EventType
from app.models.location import Location
from app.models.user import Organization
from app.services.public_events import PUBLIC_EVENT_TYPES, upcoming_public_events

pytestmark = pytest.mark.integration


async def _org(db, slug) -> Organization:
    org = Organization(name=slug, slug=slug)
    db.add(org)
    await db.flush()
    return org


async def _event(db, org, title, days=7, **fields) -> Event:
    start = datetime.now(timezone.utc) + timedelta(days=days)
    values = {
        "event_type": EventType.PUBLIC_EDUCATION,
        "start_datetime": start,
        "end_datetime": start + timedelta(hours=2),
        **fields,
    }
    event = Event(organization_id=str(org.id), title=title, **values)
    db.add(event)
    await db.flush()
    return event


async def test_the_four_public_types_and_no_other(db_session):
    org = await _org(db_session, "one")
    for kind in EventType:
        await _event(db_session, org, kind.value, event_type=kind)
    events = await upcoming_public_events(db_session, str(org.id))
    assert {event.title for event in events} == {
        "public_education",
        "fundraiser",
        "ceremony",
        "social",
    }
    assert {kind.value for kind in PUBLIC_EVENT_TYPES} == {e.title for e in events}


async def test_drafts_cancelled_and_past_events_are_held_back(db_session):
    org = await _org(db_session, "one")
    await _event(db_session, org, "kept")
    await _event(db_session, org, "draft", is_draft=True)
    await _event(db_session, org, "cancelled", is_cancelled=True)
    await _event(db_session, org, "past", days=-1)
    events = await upcoming_public_events(db_session, str(org.id))
    assert [event.title for event in events] == ["kept"]


async def test_an_event_stays_listed_until_it_ends(db_session):
    org = await _org(db_session, "one")
    now = datetime.now(timezone.utc)
    await _event(
        db_session,
        org,
        "open house, on now",
        start_datetime=now - timedelta(hours=1),
        end_datetime=now + timedelta(hours=1),
    )
    await _event(
        db_session,
        org,
        "ended",
        start_datetime=now - timedelta(hours=3),
        end_datetime=now - timedelta(minutes=5),
    )
    events = await upcoming_public_events(db_session, str(org.id))
    assert [event.title for event in events] == ["open house, on now"]


async def test_soonest_first_and_only_the_departments_own(db_session):
    org = await _org(db_session, "one")
    other = await _org(db_session, "two")
    await _event(db_session, org, "later", days=9)
    await _event(db_session, org, "sooner", days=2)
    await _event(db_session, other, "theirs", days=1)
    events = await upcoming_public_events(db_session, str(org.id))
    assert [event.title for event in events] == ["sooner", "later"]


async def test_the_limit_is_honoured(db_session):
    org = await _org(db_session, "one")
    for number in range(4):
        await _event(db_session, org, f"event {number}", days=number + 1)
    events = await upcoming_public_events(db_session, str(org.id), limit=3)
    assert [event.title for event in events] == ["event 0", "event 1", "event 2"]


async def test_the_public_calendar_endpoint_answers_from_the_same_rule(db_session):
    org = await _org(db_session, "one")
    await _event(db_session, org, "Open house", location="Station 1")
    await _event(db_session, org, "Drill", event_type=EventType.TRAINING)
    items = await get_public_calendar(organization_id=str(org.id), db=db_session)
    assert [(item.title, item.event_type, item.location) for item in items] == [
        ("Open house", "public_education", "Station 1")
    ]


async def test_a_facility_event_publishes_the_facility_name(db_session):
    # The event form clears the free-text box when a place is picked from the
    # department's locations, so reading the box alone published no place.
    org = await _org(db_session, "one")
    station = Location(organization_id=str(org.id), name="Station 1")
    db_session.add(station)
    await db_session.flush()
    await _event(db_session, org, "Open house", location_id=str(station.id))
    await _event(db_session, org, "Park safety day", days=8, location="City Park")
    db_session.expunge_all()

    items = await get_public_calendar(organization_id=str(org.id), db=db_session)

    assert [(item.title, item.location) for item in items] == [
        ("Open house", "Station 1"),
        ("Park safety day", "City Park"),
    ]


async def test_the_offset_pages_on(db_session):
    org = await _org(db_session, "one")
    for number in range(4):
        await _event(db_session, org, f"event {number}", days=number + 1)
    events = await upcoming_public_events(db_session, str(org.id), limit=2, offset=2)
    assert [event.title for event in events] == ["event 2", "event 3"]
