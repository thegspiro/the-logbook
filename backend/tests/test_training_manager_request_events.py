"""
A training manager and the event a public request was scheduled onto.

Rescheduling a request needs ``events.manage``. A training manager edits a
Training event without it, and an event a request was scheduled onto can be
re-typed to Training by an event manager. Since 2026-12-17 a calendar edit of
such an event also moves the request's confirmed date and its volunteer signup
sheet, so the training manager's edit would have rescheduled the request
through the back door.

Owner decision, 2026-12-18: that edit is refused. Judged by what it changes:
an edit that leaves the date, time and volunteer setup time as they are still
goes through, and an event manager moves all three as before.
"""

import uuid
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import events as events_endpoint
from app.models.event import Event
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestStatus,
)
from app.models.user import User
from app.schemas.event import EventPostpone, EventUpdate
from app.services.event_request_service import (
    RequestMoveNotAllowedError,
    follow_calendar_event,
)
from app.services.event_service import EventService
from tests.test_event_update_training_details import _event as _training_event
from tests.test_event_update_training_details import dept  # noqa: F401

pytestmark = pytest.mark.integration


async def _user(db, user_id) -> User:
    result = await db.execute(
        select(User)
        .options(selectinload(User.positions))
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
    )
    return result.scalar_one()


async def _event_from_a_request(db, dept):  # noqa: F811
    """A Training event with a scheduled public request behind it."""
    event_id = await _training_event(db, dept)
    event = await db.scalar(select(Event).where(Event.id == event_id))
    request = EventRequest(
        organization_id=dept["org"],
        contact_name="Pat Rivera",
        contact_email="pat@example.test",
        outreach_type="station_tour",
        description="CPR night for the scout troop",
        status=EventRequestStatus.SCHEDULED,
        event_id=event_id,
        event_date=event.start_datetime,
        event_end_date=event.end_datetime,
    )
    db.add(request)
    await db.flush()
    return event, request


async def _moved(db, request) -> list:
    rows = await db.execute(
        select(EventRequestActivity).where(
            EventRequestActivity.request_id == request.id,
            EventRequestActivity.action == "rescheduled_from_calendar",
        )
    )
    return list(rows.scalars().all())


@pytest.fixture
def audit():
    with patch.object(events_endpoint, "log_audit_event", AsyncMock()) as logged:
        yield logged


class TestTheService:
    async def test_a_move_is_refused_for_an_editor_who_may_not_reschedule(
        self, db_session, dept  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        was = request.event_date
        event.start_datetime += timedelta(days=1)
        event.end_datetime += timedelta(days=1)

        with pytest.raises(RequestMoveNotAllowedError, match="event manager"):
            await follow_calendar_event(
                db_session, event, dept["training_manager"], may_move_request=False
            )

        assert request.event_date == was
        assert await _moved(db_session, request) == []

    async def test_a_setup_time_change_is_refused_too(
        self, db_session, dept  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        event.volunteer_setup_minutes = 30

        with pytest.raises(RequestMoveNotAllowedError):
            await follow_calendar_event(
                db_session, event, dept["training_manager"], may_move_request=False
            )

        assert request.volunteer_setup_minutes is None

    async def test_an_edit_that_moves_nothing_is_not_refused(
        self, db_session, dept  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)

        await follow_calendar_event(
            db_session, event, dept["training_manager"], may_move_request=False
        )

        assert await _moved(db_session, request) == []


class TestTheRoutes:
    async def test_a_training_manager_cannot_move_the_event(
        self, db_session, dept, audit  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        manager = await _user(db_session, dept["training_manager"])
        start, end = event.start_datetime, event.end_datetime
        later = start + timedelta(days=2)

        with pytest.raises(HTTPException) as refused:
            await events_endpoint.update_event(
                background_tasks=BackgroundTasks(),
                event_id=uuid.UUID(event.id),
                event_data=EventUpdate(
                    start_datetime=later, end_datetime=later + timedelta(hours=3)
                ),
                db=db_session,
                current_user=manager,
            )

        assert refused.value.status_code == 403
        assert "event manager" in refused.value.detail
        assert request.event_date == start
        assert request.event_end_date == end

    async def test_nor_the_series_it_belongs_to(
        self, db_session, dept, audit  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        manager = await _user(db_session, dept["training_manager"])

        with pytest.raises(HTTPException) as refused:
            await events_endpoint.update_future_events(
                event_id=uuid.UUID(event.id),
                event_data=EventUpdate(volunteer_setup_minutes=30),
                db=db_session,
                current_user=manager,
            )

        assert refused.value.status_code == 403
        assert request.volunteer_setup_minutes is None

    async def test_nor_postpone_it(self, db_session, dept, audit):  # noqa: F811
        event, request = await _event_from_a_request(db_session, dept)
        manager = await _user(db_session, dept["training_manager"])
        start = event.start_datetime
        later = start + timedelta(days=3)

        with pytest.raises(HTTPException) as refused:
            await events_endpoint.postpone_event(
                event_id=uuid.UUID(event.id),
                postpone_data=EventPostpone(
                    new_start_datetime=later,
                    new_end_datetime=later + timedelta(hours=3),
                    reason="The instructor is unavailable that evening.",
                    send_notifications=False,
                ),
                db=db_session,
                current_user=manager,
            )

        assert refused.value.status_code == 403
        assert request.event_date == start

    async def test_a_training_manager_still_edits_what_moves_nothing(
        self, db_session, dept, audit  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        manager = await _user(db_session, dept["training_manager"])

        response = await events_endpoint.update_event(
            background_tasks=BackgroundTasks(),
            event_id=uuid.UUID(event.id),
            # The form re-sends the times it shows, unchanged.
            event_data=EventUpdate(
                description="Bring gloves",
                start_datetime=event.start_datetime,
                end_datetime=event.end_datetime,
            ),
            db=db_session,
            current_user=manager,
        )

        assert response.description == "Bring gloves"
        assert await _moved(db_session, request) == []

    async def test_an_event_manager_still_moves_all_three(
        self, db_session, dept, audit  # noqa: F811
    ):
        event, request = await _event_from_a_request(db_session, dept)
        officer = await _user(db_session, dept["officer"])
        later = event.start_datetime + timedelta(days=2)

        await events_endpoint.update_event(
            background_tasks=BackgroundTasks(),
            event_id=uuid.UUID(event.id),
            event_data=EventUpdate(
                start_datetime=later, end_datetime=later + timedelta(hours=3)
            ),
            db=db_session,
            current_user=officer,
        )

        await db_session.refresh(request)
        assert len(await _moved(db_session, request)) == 1

    async def test_a_training_event_with_no_request_is_moved_as_before(
        self, db_session, dept, audit  # noqa: F811
    ):
        event_id = await _training_event(db_session, dept)
        manager = await _user(db_session, dept["training_manager"])
        event = await db_session.scalar(select(Event).where(Event.id == event_id))
        later = event.start_datetime + timedelta(days=2)

        response = await events_endpoint.update_event(
            background_tasks=BackgroundTasks(),
            event_id=uuid.UUID(event_id),
            event_data=EventUpdate(
                start_datetime=later, end_datetime=later + timedelta(hours=3)
            ),
            db=db_session,
            current_user=manager,
        )

        assert str(response.id) == event_id
        # A service nobody has narrowed reschedules as it always did.
        assert EventService(db_session).may_move_requests is True
