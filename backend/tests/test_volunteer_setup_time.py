"""An outreach event has a start time and a volunteer setup time.

Owner decisions, 2026-12-17. The public is told when the event starts; the
members staffing it are asked to arrive some minutes earlier to set up.
Driven against real rows. Pinned:

* the arithmetic: the arrival time is the start less the setup minutes, and
  NULL, zero and junk are no setup time;
* the setup minutes are bounded on the event, the request's scheduling
  payload and the template;
* a signup sheet opened on an event with a setup time starts at the arrival
  time and ends when the event does, for an event's own sheet and for a
  request's;
* the sheet keeps that lead when the event moves, moves when the setup time
  alone changes, and returns to the start when the setup time is cleared;
* the rule that a sheet follows its event measures against the arrival time,
  so the sheet can be put on it and cannot be put on the event's own start;
* an edit of a request's calendar entry carries its start, end and setup time
  back to the request and moves the request's sheet, records that once, and
  touches nothing when the edit changed none of them, nor another
  department's request;
* the call for help tells volunteers when to arrive;
* a starter template carries a setup time into the template it becomes;
* the migration adds three nullable columns, leaves every row as it was, is
  safe to re-run, and its downgrade drops them.
"""

import importlib.util
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import sqlalchemy as sa
from pydantic import ValidationError
from sqlalchemy import select, text

from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestStatus,
)
from app.models.training import Shift
from app.schemas.event import EventCreate, EventTemplateCreate, EventUpdate
from app.schemas.event_request import EventRequestSchedule
from app.services.event_request_service import (
    RequestBusyError,
    open_staffing_shift,
    sync_calendar_event_date,
)
from app.services.event_service import EventService
from app.services.event_staffing_service import send_event_volunteer_call
from app.services.event_template_starters import (
    STARTER_TEMPLATES,
    get_starter,
    starter_template_data,
)
from app.services.scheduling_service import SchedulingService
from app.utils.volunteer_setup import (
    MAX_VOLUNTEER_SETUP_MINUTES,
    arrival_if_earlier,
    setup_minutes,
    volunteer_arrival,
)
from tests import test_event_staffing as staffing_support
from tests.test_event_staffing import _dept, _event, _open, _sheet


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _start() -> datetime:
    # Read per test: the shared clock is re-read as each test starts.
    return staffing_support.START


class TestTheArithmetic:
    def test_arrival_is_the_start_less_the_setup_minutes(self):
        start = datetime(2027, 3, 6, 15, 0, tzinfo=timezone.utc)
        assert volunteer_arrival(start, 45) == start - timedelta(minutes=45)

    def test_a_naive_start_is_read_as_utc(self):
        naive = datetime(2027, 3, 6, 15, 0)
        assert volunteer_arrival(naive, 30) == datetime(
            2027, 3, 6, 14, 30, tzinfo=timezone.utc
        )

    @pytest.mark.parametrize("value", [None, 0, -15, "30", 12.5, True])
    def test_nothing_usable_is_no_setup_time(self, value):
        start = datetime(2027, 3, 6, 15, 0, tzinfo=timezone.utc)
        assert setup_minutes(value) == 0
        assert volunteer_arrival(start, value) == start
        assert arrival_if_earlier(start, value) is None

    def test_a_stored_value_over_the_limit_is_held_to_it(self):
        assert setup_minutes(10_000) == MAX_VOLUNTEER_SETUP_MINUTES

    def test_the_arrival_line_is_only_for_a_real_setup_time(self):
        start = datetime(2027, 3, 6, 15, 0, tzinfo=timezone.utc)
        assert arrival_if_earlier(start, 30) == start - timedelta(minutes=30)
        assert arrival_if_earlier(None, 30) is None


class TestTheBounds:
    def _event(self, **extra):
        start = datetime(2027, 3, 6, 15, 0, tzinfo=timezone.utc)
        return {
            "title": "Open House",
            "event_type": "public_education",
            "start_datetime": start,
            "end_datetime": start + timedelta(hours=2),
            **extra,
        }

    def test_an_event_takes_a_setup_time(self):
        assert EventCreate(**self._event()).volunteer_setup_minutes is None
        created = EventCreate(**self._event(volunteer_setup_minutes=30))
        assert created.volunteer_setup_minutes == 30

    @pytest.mark.parametrize("minutes", [-1, MAX_VOLUNTEER_SETUP_MINUTES + 1])
    def test_out_of_range_minutes_are_refused_everywhere(self, minutes):
        start = datetime(2027, 3, 6, 15, 0, tzinfo=timezone.utc)
        with pytest.raises(ValidationError):
            EventCreate(**self._event(volunteer_setup_minutes=minutes))
        with pytest.raises(ValidationError):
            EventUpdate(volunteer_setup_minutes=minutes)
        with pytest.raises(ValidationError):
            EventRequestSchedule(event_date=start, volunteer_setup_minutes=minutes)
        with pytest.raises(ValidationError):
            EventTemplateCreate(name="Tour", default_volunteer_setup_minutes=minutes)

    def test_an_update_tells_omitted_from_cleared(self):
        assert "volunteer_setup_minutes" not in EventUpdate(title="x").model_dump(
            exclude_unset=True
        )
        cleared = EventUpdate(volunteer_setup_minutes=None).model_dump(
            exclude_unset=True
        )
        assert cleared == {"volunteer_setup_minutes": None}


async def _event_with_setup(db, org, officer, minutes):
    event = await _event(db, org, officer)
    event.volunteer_setup_minutes = minutes
    await db.flush()
    return event


async def _request_for(db, org, event=None, *, minutes=None, org_id=None):
    start = _start()
    request = EventRequest(
        organization_id=org_id or org.id,
        contact_name="Pat Rivera",
        contact_email="pat@example.test",
        outreach_type="station_tour",
        description="Fire safety night",
        status=EventRequestStatus.SCHEDULED,
        event_id=event.id if event is not None else None,
        event_date=start,
        event_end_date=start + timedelta(hours=2),
        volunteer_setup_minutes=minutes,
    )
    db.add(request)
    await db.flush()
    return request


async def _request_sheet(db, request) -> Shift:
    shift = await db.scalar(select(Shift).where(Shift.id == request.staffing_shift_id))
    assert shift is not None
    await db.refresh(shift)
    return shift


async def _activity(db, request, action) -> list[EventRequestActivity]:
    rows = await db.execute(
        select(EventRequestActivity).where(
            EventRequestActivity.request_id == request.id,
            EventRequestActivity.action == action,
        )
    )
    return list(rows.scalars().all())


@pytest.mark.integration
class TestAnEventsOwnSheet:
    async def test_the_sheet_starts_when_volunteers_arrive(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event_with_setup(db_session, org, officer, 45)

        await _open(db_session, officer, event, ("educator", 1))

        shift = await _sheet(db_session, event)
        start = _start()
        assert _utc(shift.start_time) == start - timedelta(minutes=45)
        assert _utc(shift.end_time) == start + timedelta(hours=2)
        # The event itself is still when the public was told.
        assert _utc(event.start_datetime) == start

    async def test_no_setup_time_leaves_the_sheet_on_the_start(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)

        await _open(db_session, officer, event, ("educator", 1))

        assert _utc((await _sheet(db_session, event)).start_time) == _start()

    async def test_the_sheet_keeps_its_lead_when_the_event_moves(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event_with_setup(db_session, org, officer, 30)
        await _open(db_session, officer, event, ("educator", 1))

        later = _start() + timedelta(days=3)
        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(start_datetime=later, end_datetime=later + timedelta(hours=3)),
            updated_by=officer.id,
        )

        shift = await _sheet(db_session, event)
        assert _utc(shift.start_time) == later - timedelta(minutes=30)
        assert _utc(shift.end_time) == later + timedelta(hours=3)

    async def test_changing_the_setup_time_alone_moves_the_sheet(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)
        await _open(db_session, officer, event, ("educator", 1))

        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(volunteer_setup_minutes=60),
            updated_by=officer.id,
        )

        shift = await _sheet(db_session, event)
        start = _start()
        assert _utc(shift.start_time) == start - timedelta(minutes=60)
        assert _utc(shift.end_time) == start + timedelta(hours=2)

    async def test_clearing_the_setup_time_returns_the_sheet(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event_with_setup(db_session, org, officer, 60)
        await _open(db_session, officer, event, ("educator", 1))

        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(volunteer_setup_minutes=None),
            updated_by=officer.id,
        )

        assert _utc((await _sheet(db_session, event)).start_time) == _start()

    async def test_the_sheet_follows_the_arrival_time_not_the_start(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event_with_setup(db_session, org, officer, 30)
        await _open(db_session, officer, event, ("educator", 1))
        shift = await _sheet(db_session, event)
        start = _start()
        service = SchedulingService(db_session)

        # By hand onto the event's own start: that is not when its
        # volunteers are due, so the rule refuses it.
        moved, error = await service.update_shift(
            uuid.UUID(shift.id), org.id, {"start_time": start}
        )
        assert moved is None
        assert "follows its event" in error

        # Left where the event puts it, with something else changed.
        saved, error = await service.update_shift(
            uuid.UUID(shift.id),
            org.id,
            {
                "shift_date": shift.shift_date,
                "start_time": start - timedelta(minutes=30),
                "end_time": start + timedelta(hours=2),
                "notes": "Park behind the pavilion.",
            },
        )
        assert error is None
        assert saved is not None

    async def test_the_call_for_help_says_when_to_arrive(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event_with_setup(db_session, org, officer, 30)
        await _open(db_session, officer, event, ("educator", 1))
        await db_session.refresh(event)
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with patch(
            "app.services.email_service.EmailService", return_value=email_service
        ):
            await send_event_volunteer_call(db_session, event, org, message=None)

        from zoneinfo import ZoneInfo

        tz = ZoneInfo("America/Chicago")
        start = _start()
        arrive = (start - timedelta(minutes=30)).astimezone(tz).strftime("%I:%M %p")
        body = email_service.send_email.await_args.kwargs["text_body"]
        assert f"Volunteers arrive: {arrive}" in body
        # "When" is still the event's own start.
        when = start.astimezone(tz).strftime("%A, %B %d, %Y at %I:%M %p")
        assert f"When: {when}" in body

    async def test_the_call_has_no_arrival_line_without_a_setup_time(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)
        await _open(db_session, officer, event, ("educator", 1))
        await db_session.refresh(event)
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with patch(
            "app.services.email_service.EmailService", return_value=email_service
        ):
            await send_event_volunteer_call(db_session, event, org, message=None)

        body = email_service.send_email.await_args.kwargs["text_body"]
        assert "Volunteers arrive" not in body


@pytest.mark.integration
class TestARequestsSheet:
    async def test_the_sheet_starts_when_volunteers_arrive(self, db_session):
        org, officer = await _dept(db_session)
        request = await _request_for(db_session, org, minutes=45)

        shift, error = await open_staffing_shift(
            db_session, request, org, [{"role": "educator", "count": 1}], officer.id
        )

        assert error is None
        start = _start()
        assert _utc(shift.start_time) == start - timedelta(minutes=45)
        assert _utc(shift.end_time) == start + timedelta(hours=2)


@pytest.mark.integration
class TestACalendarEditOfARequestsEvent:
    async def _scheduled(self, db_session, minutes=None):
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)
        event.volunteer_setup_minutes = minutes
        request = await _request_for(db_session, org, event, minutes=minutes)
        shift, error = await open_staffing_shift(
            db_session, request, org, [{"role": "educator", "count": 1}], officer.id
        )
        assert error is None
        await db_session.flush()
        return org, officer, event, request

    async def test_the_request_and_its_sheet_move_with_the_event(self, db_session):
        org, officer, event, request = await self._scheduled(db_session)

        later = _start() + timedelta(days=2, hours=1)
        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(
                start_datetime=later,
                end_datetime=later + timedelta(hours=3),
                volunteer_setup_minutes=30,
            ),
            updated_by=officer.id,
        )

        await db_session.refresh(request)
        assert _utc(request.event_date) == later
        assert _utc(request.event_end_date) == later + timedelta(hours=3)
        assert request.volunteer_setup_minutes == 30
        shift = await _request_sheet(db_session, request)
        assert _utc(shift.start_time) == later - timedelta(minutes=30)
        assert _utc(shift.end_time) == later + timedelta(hours=3)
        # Said once on the request, by whoever made the edit.
        logged = await _activity(db_session, request, "rescheduled_from_calendar")
        assert len(logged) == 1
        assert logged[0].performed_by == officer.id
        assert logged[0].details["volunteer_setup_minutes"] == 30

    async def test_the_setup_time_alone_carries_back(self, db_session):
        org, officer, event, request = await self._scheduled(db_session)

        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(volunteer_setup_minutes=20),
            updated_by=officer.id,
        )

        await db_session.refresh(request)
        start = _start()
        assert request.volunteer_setup_minutes == 20
        assert _utc(request.event_date) == start
        shift = await _request_sheet(db_session, request)
        assert _utc(shift.start_time) == start - timedelta(minutes=20)

    async def test_an_edit_that_moves_nothing_records_nothing(self, db_session):
        org, officer, event, request = await self._scheduled(db_session, minutes=30)
        before = await _request_sheet(db_session, request)
        was = (before.shift_date, before.start_time, before.end_time)

        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(title="Station Tour for Troop 12"),
            updated_by=officer.id,
        )

        await db_session.refresh(request)
        assert _utc(request.event_date) == _start()
        assert request.volunteer_setup_minutes == 30
        after = await _request_sheet(db_session, request)
        assert (after.shift_date, after.start_time, after.end_time) == was
        assert await _activity(db_session, request, "rescheduled_from_calendar") == []

    async def test_another_departments_request_is_left_alone(self, db_session):
        # A request row that names this event from another department must
        # not be reachable through the link (pitfall #14).
        org, officer = await _dept(db_session)
        other_org, _outsider = await _dept(db_session)
        event = await _event(db_session, org, officer)
        foreign = await _request_for(db_session, org, event, org_id=other_org.id)

        later = _start() + timedelta(days=2)
        await EventService(db_session).update_event(
            event.id,
            org.id,
            EventUpdate(start_datetime=later, end_datetime=later + timedelta(hours=2)),
            updated_by=officer.id,
        )

        await db_session.refresh(foreign)
        assert _utc(foreign.event_date) == _start()
        assert await _activity(db_session, foreign, "rescheduled_from_calendar") == []


@pytest.mark.integration
class TestASetupOnlySeriesEdit:
    async def test_every_occurrences_sheet_moves(self, db_session):
        # "This and all future events" with only the setup time changed: the
        # public start and end stay put, so the sheets were left behind.
        org, officer = await _dept(db_session)
        first = await _event(db_session, org, officer)
        second = await _event(db_session, org, officer)
        second.start_datetime = _start() + timedelta(days=7)
        second.end_datetime = _start() + timedelta(days=7, hours=2)
        second.recurrence_parent_id = first.id
        first.is_recurring = True
        await db_session.flush()
        await _open(db_session, officer, first, ("educator", 1))
        await _open(db_session, officer, second, ("educator", 1))

        updated = await EventService(db_session).update_future_events(
            first.id,
            org.id,
            EventUpdate(volunteer_setup_minutes=30),
            updated_by=officer.id,
        )

        assert updated == 2
        for event in (first, second):
            await db_session.refresh(event)
            shift = await _sheet(db_session, event)
            assert _utc(shift.start_time) == _utc(event.start_datetime) - timedelta(
                minutes=30
            )
            assert _utc(shift.end_time) == _utc(event.end_datetime)


@pytest.mark.integration
class TestTheRequestMovesItsEntry:
    async def test_a_setup_time_set_on_the_request_reaches_the_entry(self, db_session):
        # Rescheduling with no new calendar entry asked for goes through
        # sync_calendar_event_date, which sent the dates and the room only:
        # the entry kept its old setup time and copied it back over the
        # request's new one.
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)
        request = await _request_for(db_session, org, event)
        shift, error = await open_staffing_shift(
            db_session, request, org, [{"role": "educator", "count": 1}], officer.id
        )
        assert error is None
        later = _start() + timedelta(days=4)
        request.event_date = later
        request.event_end_date = later + timedelta(hours=2)
        request.volunteer_setup_minutes = 45

        refusal = await sync_calendar_event_date(db_session, request, officer.id)

        assert refusal is None
        await db_session.refresh(event)
        assert _utc(event.start_datetime) == later
        assert event.volunteer_setup_minutes == 45
        assert request.volunteer_setup_minutes == 45
        sheet = await _request_sheet(db_session, request)
        assert _utc(sheet.start_time) == later - timedelta(minutes=45)

    async def test_a_setup_time_alone_reaches_the_entry(self, db_session):
        org, officer = await _dept(db_session)
        event = await _event(db_session, org, officer)
        request = await _request_for(db_session, org, event)
        request.volunteer_setup_minutes = 20

        refusal = await sync_calendar_event_date(db_session, request, officer.id)

        assert refusal is None
        await db_session.refresh(event)
        assert event.volunteer_setup_minutes == 20
        assert _utc(event.start_datetime) == _start()


@pytest.fixture
async def two_sessions(_initialize_database):
    """Two sessions on their own connections, for a real row lock."""
    from app.core.database import database_manager

    factory = database_manager.session_factory
    sessions = [factory(), factory()]
    try:
        yield sessions
    finally:
        for session in sessions:
            await session.rollback()
            await session.close()


@pytest.mark.integration
class TestARequestLockedByAnotherTransaction:
    async def test_the_calendar_edit_is_refused_and_writes_nothing(self, two_sessions):
        # Another transaction holds the request (opening its signup sheet
        # from the dates this edit would change). Skipping the request left
        # the entry on the new time and the request and its sheet on the
        # old; waiting could deadlock, since that path locks the event next.
        from app.core.database import database_manager
        from app.models.event import Event
        from app.models.user import Organization

        holder, editor = two_sessions
        org, officer = await _dept(holder)
        event = await _event(holder, org, officer)
        request = await _request_for(holder, org, event)
        await holder.commit()
        org_id, officer_id, event_id, request_id = (
            org.id,
            officer.id,
            event.id,
            request.id,
        )
        start = _start()
        try:
            await holder.execute(
                select(EventRequest)
                .where(EventRequest.id == request_id)
                .with_for_update()
            )

            later = start + timedelta(days=2)
            with pytest.raises(RequestBusyError, match="being changed right now"):
                await EventService(editor).update_event(
                    event_id,
                    org_id,
                    EventUpdate(
                        start_datetime=later, end_datetime=later + timedelta(hours=2)
                    ),
                    updated_by=officer_id,
                )
            # The endpoint's session rolls back on the refusal, as here.
            await editor.rollback()
            await holder.rollback()

            verifier = database_manager.session_factory()
            try:
                stored = await verifier.scalar(
                    select(Event).where(Event.id == event_id)
                )
                assert _utc(stored.start_datetime) == start
            finally:
                await verifier.close()
        finally:
            for session in (holder, editor):
                await session.rollback()
            cleanup = database_manager.session_factory()
            try:
                await cleanup.execute(
                    EventRequest.__table__.delete().where(EventRequest.id == request_id)
                )
                await cleanup.execute(
                    Event.__table__.delete().where(Event.id == event_id)
                )
                await cleanup.execute(
                    staffing_support.User.__table__.delete().where(
                        staffing_support.User.id == officer_id
                    )
                )
                await cleanup.execute(
                    Organization.__table__.delete().where(Organization.id == org_id)
                )
                await cleanup.commit()
            finally:
                await cleanup.close()


class TestStarterTemplates:
    def test_every_starter_carries_a_setup_time_within_bounds(self):
        for starter in STARTER_TEMPLATES:
            minutes = starter["default_volunteer_setup_minutes"]
            assert 0 < minutes <= MAX_VOLUNTEER_SETUP_MINUTES, starter["key"]

    def test_the_template_a_starter_becomes_has_it(self):
        starter = get_starter("station_tour")
        data = starter_template_data(None, starter)
        assert (
            data["default_volunteer_setup_minutes"]
            == starter["default_volunteer_setup_minutes"]
        )
        # And it is a value the template schema accepts.
        EventTemplateCreate(**data)


_REVISION = "c4e19a7d3b58"
_SCRATCH = (
    ("x_setup_events", "volunteer_setup_minutes"),
    ("x_setup_event_requests", "volunteer_setup_minutes"),
    ("x_setup_event_templates", "default_volunteer_setup_minutes"),
)


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("volunteer_setup", matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)

    def _drop():
        with engine.begin() as conn:
            for table, _column in _SCRATCH:
                conn.execute(text(f"DROP TABLE IF EXISTS {table}"))

    _drop()
    yield engine
    _drop()
    engine.dispose()


def _run(engine, step: str, columns=_SCRATCH):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    assert module.COLUMNS == (
        ("events", "volunteer_setup_minutes"),
        ("event_requests", "volunteer_setup_minutes"),
        ("event_templates", "default_volunteer_setup_minutes"),
    )
    module.COLUMNS = columns
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _create_with_rows(engine, tables=_SCRATCH):
    with engine.begin() as conn:
        for table, _column in tables:
            conn.execute(
                text(
                    f"CREATE TABLE {table} ("
                    " id VARCHAR(36) PRIMARY KEY, name VARCHAR(200) NOT NULL)"
                )
            )
            conn.execute(
                text(
                    f"INSERT INTO {table} (id, name) VALUES ('a', 'One'), ('b', 'Two')"
                )
            )


def _rows(engine, table: str, columns: str):
    with engine.connect() as conn:
        return [
            tuple(r)
            for r in conn.execute(text(f"SELECT {columns} FROM {table} ORDER BY id"))
        ]


def _columns(engine, table: str) -> dict:
    return {c["name"]: c for c in sa.inspect(engine).get_columns(table)}


@pytest.mark.integration
class TestTheMigration:
    def test_upgrade_adds_nullable_columns_null_on_every_row(self, scratch_engine):
        _create_with_rows(scratch_engine)

        _run(scratch_engine, "upgrade")
        _run(scratch_engine, "upgrade")  # a re-run changes nothing

        for table, column in _SCRATCH:
            added = _columns(scratch_engine, table)[column]
            assert added["nullable"] is True
            assert added["default"] is None
            assert _rows(scratch_engine, table, f"id, name, {column}") == [
                ("a", "One", None),
                ("b", "Two", None),
            ]

    def test_a_missing_table_is_passed_over(self, scratch_engine):
        # A database whose tables create_all() has yet to build.
        _create_with_rows(scratch_engine, _SCRATCH[:1])

        _run(scratch_engine, "upgrade")
        _run(scratch_engine, "downgrade")

        assert "volunteer_setup_minutes" not in _columns(scratch_engine, _SCRATCH[0][0])

    def test_downgrade_drops_them_and_keeps_the_rows(self, scratch_engine):
        _create_with_rows(scratch_engine)
        _run(scratch_engine, "upgrade")

        _run(scratch_engine, "downgrade")
        _run(scratch_engine, "downgrade")  # a re-run changes nothing

        for table, column in _SCRATCH:
            assert column not in _columns(scratch_engine, table)
            assert _rows(scratch_engine, table, "id, name") == [
                ("a", "One"),
                ("b", "Two"),
            ]
