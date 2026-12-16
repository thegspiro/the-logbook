"""A custom event category's hour mapping credits its events.

Events Settings → Hour Tracking offers a mapping per custom event category as
well as per event type. Both readers resolved the type first and the custom
category only for an event with no type, and ``events.event_type`` is NOT
NULL, so a custom category's mapping never credited anybody: a department
that mapped its "Parade" category to Community Outreach saw the mapping saved
and listed, and no hours.

A custom category with a mapping now replaces its type's mapping; one with
none falls back to the type. Replacing rather than adding keeps an hour from
being credited twice, as an apparatus night's own category does.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    EventHourMapping,
)
from app.models.event import Event, EventRSVP, EventType
from app.models.user import Organization, User, UserStatus
from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import EventService

pytestmark = pytest.mark.integration


async def _org(db) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Custom Category FD",
        slug=f"cc-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={},
    )
    db.add(org)
    await db.flush()
    return org


async def _member(db, org) -> User:
    tag = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{tag}",
        email=f"{tag}@cc.test",
        first_name="C",
        last_name="C",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _category(db, org, name: str) -> AdminHoursCategory:
    category = AdminHoursCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        is_active=True,
        require_approval=False,
    )
    db.add(category)
    await db.flush()
    return category


async def _map(db, org, category, **source) -> None:
    db.add(
        EventHourMapping(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            admin_hours_category_id=category.id,
            percentage=100,
            is_active=True,
            **source,
        )
    )
    await db.flush()


async def _event(db, org, custom_category) -> Event:
    start = datetime.now(timezone.utc) - timedelta(days=1)
    event = Event(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        title="Memorial Day parade",
        event_type=EventType.CEREMONY,
        custom_category=custom_category,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
    )
    db.add(event)
    await db.flush()
    return event


async def _credited_categories(db, org, event) -> list[str]:
    """Credit one attendee two hours and return the category names written."""
    member = await _member(db, org)
    rsvp = EventRSVP(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        event_id=event.id,
        user_id=member.id,
    )
    db.add(rsvp)
    await db.flush()
    await AdminHoursService(db).credit_event_attendance(
        organization_id=org.id,
        user_id=member.id,
        event_id=event.id,
        rsvp_id=rsvp.id,
        event_title=event.title,
        check_in_at=event.start_datetime,
        check_out_at=event.end_datetime,
        duration_minutes=120,
        event_type=event.event_type.value,
        custom_category=event.custom_category,
        resync=True,
    )
    rows = await db.execute(
        select(AdminHoursCategory.name)
        .join(AdminHoursEntry, AdminHoursEntry.category_id == AdminHoursCategory.id)
        .where(AdminHoursEntry.source_rsvp_id == rsvp.id)
    )
    return sorted(rows.scalars().all())


async def test_a_mapped_custom_category_credits_its_own_category(db_session):
    org = await _org(db_session)
    outreach = await _category(db_session, org, "Community Outreach")
    await _map(db_session, org, outreach, custom_category="parade")
    event = await _event(db_session, org, "parade")

    assert await _credited_categories(db_session, org, event) == ["Community Outreach"]
    hours, label = await EventService(db_session).resolve_credited_hours(event, org.id)
    assert (hours, label) == (2.0, "Community Outreach")


async def test_it_replaces_the_type_mapping_rather_than_adding_to_it(db_session):
    org = await _org(db_session)
    outreach = await _category(db_session, org, "Community Outreach")
    ceremonies = await _category(db_session, org, "Ceremonies")
    await _map(db_session, org, outreach, custom_category="parade")
    await _map(db_session, org, ceremonies, event_type="ceremony")
    event = await _event(db_session, org, "parade")

    assert await _credited_categories(db_session, org, event) == ["Community Outreach"]
    _hours, label = await EventService(db_session).resolve_credited_hours(event, org.id)
    assert label == "Community Outreach"


async def test_an_unmapped_custom_category_falls_back_to_the_type(db_session):
    org = await _org(db_session)
    ceremonies = await _category(db_session, org, "Ceremonies")
    await _map(db_session, org, ceremonies, event_type="ceremony")
    event = await _event(db_session, org, "parade")

    assert await _credited_categories(db_session, org, event) == ["Ceremonies"]
    _hours, label = await EventService(db_session).resolve_credited_hours(event, org.id)
    assert label == "Ceremonies"


@pytest.mark.parametrize(
    "source",
    [{"event_type": "ceremony"}, {"custom_category": "parade"}],
    ids=["event type", "custom category"],
)
async def test_a_second_mapping_to_the_same_category_is_refused(db_session, source):
    # Two shares to one category would be credited as one ledger entry, the
    # later share overwriting the earlier, while the card added them. The
    # table's unique key cannot catch it: one source column is always NULL.
    org = await _org(db_session)
    outreach = await _category(db_session, org, "Community Outreach")
    service = AdminHoursService(db_session)
    create = dict(
        organization_id=org.id,
        created_by=None,
        event_type=None,
        custom_category=None,
        admin_hours_category_id=outreach.id,
        percentage=50,
    )
    await service.create_event_hour_mapping(**{**create, **source})

    with pytest.raises(ValueError, match="already maps to that category"):
        await service.create_event_hour_mapping(**{**create, **source})
