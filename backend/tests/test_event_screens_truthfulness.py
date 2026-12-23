"""What the event screens promise, checked against what the server does.

- A guest staff listed by name alone is the guest who signs in with an email,
  not a second person on the list.
- A template, a series and the department's defaults take no check-in window an
  event refuses, so nothing saved in one of them fails when it is used.
- "Get Directions" has an address to send, not only the name "Station 1".
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints.events import _street_address
from app.models.event import CheckInWindowType, Event, EventExternalAttendee, EventType
from app.models.location import Location
from app.models.user import Organization
from app.schemas.event import (
    EventDefaultsUpdate,
    EventTemplateCreate,
    EventTemplateUpdate,
    RecurringEventCreate,
)
from app.services.guest_check_in_service import GuestCheckInService


@pytest.mark.integration
class TestAGuestStaffListedByName:
    async def _event(self, db_session):
        org_id, event_id = str(uuid.uuid4()), str(uuid.uuid4())
        now = datetime.now(timezone.utc)
        db_session.add(
            Organization(id=org_id, name="Guest Dept", slug=f"g-{org_id[:8]}")
        )
        await db_session.flush()
        event = Event(
            id=event_id,
            organization_id=org_id,
            title="Open House",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=now - timedelta(minutes=10),
            end_datetime=now + timedelta(hours=2),
            check_in_window_type=CheckInWindowType.FLEXIBLE,
            allow_guest_check_in=True,
            guest_check_in_creates_prospect=False,
            is_cancelled=False,
        )
        db_session.add(event)
        await db_session.flush()
        return event

    async def _listed(self, db_session, event, **over):
        values = {"name": "Pat Rivera", "email": None, "checked_in": False, **over}
        db_session.add(
            EventExternalAttendee(
                id=str(uuid.uuid4()),
                organization_id=event.organization_id,
                event_id=event.id,
                **values,
            )
        )
        await db_session.flush()

    async def _sign_in(self, db_session, event, email):
        attendee, error, _, _ = await GuestCheckInService(db_session).check_in_guest(
            event=event,
            organization_id=event.organization_id,
            first_name="pat",
            last_name="Rivera",
            email=email,
        )
        assert error is None
        return attendee

    async def _rows(self, db_session, event):
        result = await db_session.execute(
            select(EventExternalAttendee).where(
                EventExternalAttendee.event_id == event.id
            )
        )
        return result.scalars().all()

    async def test_signs_in_on_the_row_staff_made(self, db_session):
        event = await self._event(db_session)
        await self._listed(db_session, event)

        await self._sign_in(db_session, event, "pat@example.com")

        rows = await self._rows(db_session, event)
        assert [(r.email, r.checked_in) for r in rows] == [("pat@example.com", True)]

    async def test_a_namesake_who_already_arrived_is_someone_else(self, db_session):
        event = await self._event(db_session)
        await self._listed(db_session, event, checked_in=True)

        await self._sign_in(db_session, event, "pat@example.com")

        assert len(await self._rows(db_session, event)) == 2

    async def test_a_namesake_with_another_email_is_someone_else(self, db_session):
        event = await self._event(db_session)
        await self._listed(db_session, event, email="other@example.com")

        await self._sign_in(db_session, event, "pat@example.com")

        assert len(await self._rows(db_session, event)) == 2


@pytest.mark.unit
class TestOneLimitOnTheCheckInWindow:
    @pytest.mark.parametrize(
        "field", ["check_in_minutes_before", "check_in_minutes_after"]
    )
    @pytest.mark.parametrize(
        ("schema", "required"),
        [
            (EventTemplateCreate, {"name": "Drill"}),
            (EventTemplateUpdate, {}),
            (EventDefaultsUpdate, {}),
            (
                RecurringEventCreate,
                {
                    "title": "Drill",
                    "event_type": "training",
                    "start_datetime": "2030-01-01T18:00:00Z",
                    "end_datetime": "2030-01-01T20:00:00Z",
                    "recurrence_pattern": "weekly",
                    "recurrence_end_date": "2030-03-01T00:00:00Z",
                },
            ),
        ],
    )
    def test_more_than_a_day_is_refused(self, schema, required, field):
        assert getattr(schema(**required, **{field: 1440}), field) == 1440
        with pytest.raises(ValidationError) as refused:
            schema(**required, **{field: 1441})
        assert [e["loc"] for e in refused.value.errors()] == [(field,)]

    def test_a_template_is_no_longer_than_an_event_can_be(self):
        with pytest.raises(ValidationError):
            EventTemplateCreate(name="Camp", default_duration_minutes=43201)


@pytest.mark.unit
class TestTheAddressForDirections:
    def test_is_the_street_address_on_one_line(self):
        location = Location(
            name="Station 1",
            address=" 6950 Main St ",
            city="Springfield",
            state="VA",
            zip="22150",
        )
        assert _street_address(location) == "6950 Main St, Springfield, VA 22150"

    def test_is_absent_without_a_street(self):
        assert _street_address(Location(name="Station 1", city="Springfield")) is None
        assert _street_address(None) is None
