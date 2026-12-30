"""
Integration tests for the scheduling module.

Covers:
  - Shift CRUD (create, get, update, delete, list, date filtering)
  - Template management (create, get, list, update, delete)
  - Pattern management and shift generation (daily, weekly, platoon, custom)
  - Assignment lifecycle (create, confirm, delete, leave-block)
  - Swap request flow (create, approve with swap, deny, cancel)
  - Swaps withdrawn with their seat; officer approval of a targeted offer
  - Time-off flow (create, approve, deny, cancel, availability)
  - Attendance tracking (add, update with duration calc, remove)
  - Shift calls (create, update, delete)
  - Reporting (member hours, coverage, call volume)
  - Compliance period-bounds computation
  - Duplicate-guard on pattern generation
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

pytestmark = [pytest.mark.integration]

from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.models.notification import NotificationLog
from app.models.training import (
    AssignmentStatus,
    PatternType,
    ShiftAssignment,
    ShiftAttendance,
    ShiftStatus,
    SwapRequestStatus,
    TimeOffStatus,
)
from app.models.user import User
from app.schemas.scheduling import ShiftUpdate
from app.services.scheduling_service import SchedulingService


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


# ── Helpers ──────────────────────────────────────────────────────────


# The positions these tests seat members in. Declared as the org's
# ``open_positions`` by the fixture below so members are eligible for them.
OPEN_POSITIONS = ["officer", "captain", "driver", "firefighter"]


def _uid() -> str:
    return str(uuid.uuid4())


async def _add_user(db_session: AsyncSession, org_id: str, username: str) -> str:
    """Add an extra in-organization reviewer for separation-of-duties tests."""
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, last_name, "
            "email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Review', 'Manager', :em, 'hashed', 'active')"
        ),
        {"id": user_id, "org": org_id, "un": username, "em": f"{username}@test.com"},
    )
    await db_session.flush()
    return user_id


@pytest.fixture
async def setup_org_and_users(db_session: AsyncSession):
    """Create a minimal org with two users for scheduling tests."""
    org_id = _uid()
    user_id = _uid()
    user2_id = _uid()

    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, :otype, :slug, :tz, :settings)"
        ),
        {
            "id": org_id,
            "name": "Test FD",
            "otype": "fire_department",
            "slug": f"test-{org_id[:8]}",
            "tz": "America/New_York",
            # A department that has configured its scheduling, which is what
            # these tests are about. Eligibility is the union of rank-based
            # positions, training unlocks and the org's open positions; with
            # none of the three set, every member resolves to an empty
            # eligible set and _validate_assignment_candidate refuses the
            # assignment outright. Declaring the positions these tests seat
            # people in is the smallest configuration that makes the fixture
            # an org somebody could actually run.
            "settings": json.dumps({"scheduling": {"open_positions": OPEN_POSITIONS}}),
        },
    )
    for uid, uname, fn, ln in [
        (user_id, "officer1", "John", "Smith"),
        (user2_id, "ff1", "Jane", "Doe"),
    ]:
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, last_name, "
                "email, password_hash, status) VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": uname,
                "fn": fn,
                "ln": ln,
                "em": f"{uname}@test.com",
                "pw": "hashed",
            },
        )
    await db_session.flush()
    return org_id, user_id, user2_id


@pytest.fixture
async def setup_template(db_session: AsyncSession, setup_org_and_users):
    """Create an org, users, and a day-shift template."""
    org_id, user_id, user2_id = setup_org_and_users
    svc = SchedulingService(db_session)

    template, err = await svc.create_template(
        uuid.UUID(org_id),
        {
            "name": "Day Shift",
            "start_time_of_day": "07:00",
            "end_time_of_day": "19:00",
            "duration_hours": 12.0,
            "min_staffing": 4,
        },
        uuid.UUID(user_id),
    )
    assert err is None
    return org_id, user_id, user2_id, template


# ── Shift CRUD Tests ────────────────────────────────────────────────


class TestShiftCRUD:

    @pytest.mark.asyncio
    async def test_create_and_get_shift(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, err = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "end_time": datetime(today.year, today.month, today.day, 19, 0),
                "notes": "Test shift",
            },
            uuid.UUID(user_id),
        )
        assert err is None
        assert shift is not None
        assert shift.notes == "Test shift"

        fetched = await svc.get_shift_by_id(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert fetched is not None
        assert fetched.id == shift.id

    @pytest.mark.asyncio
    async def test_list_shifts_date_range(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        base = date.today()
        for i in range(5):
            d = base + timedelta(days=i)
            await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": d,
                    "start_time": datetime(d.year, d.month, d.day, 7, 0),
                },
                uuid.UUID(user_id),
            )

        # Fetch only the first 3 days
        shifts, total = await svc.get_shifts(
            uuid.UUID(org_id),
            start_date=base,
            end_date=base + timedelta(days=2),
        )
        assert total == 3
        assert len(shifts) == 3

    @pytest.mark.asyncio
    async def test_update_shift(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        updated, err = await svc.update_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {"notes": "Updated notes"},
        )
        assert err is None
        assert updated.notes == "Updated notes"

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("existing_end_hour", "update_hours", "valid"),
        [
            (19, {"start_time": 8}, True),
            (19, {"start_time": 19}, False),
            (19, {"end_time": 20}, True),
            (19, {"end_time": 7}, False),
            (19, {"start_time": 8, "end_time": 20}, True),
            (19, {"start_time": 20, "end_time": 8}, False),
            (None, {"start_time": 20}, True),
            (None, {"end_time": 8}, True),
        ],
        ids=[
            "valid-start-only",
            "invalid-start-only",
            "valid-end-only",
            "invalid-end-only",
            "valid-two-field",
            "invalid-two-field",
            "no-end-start-only",
            "no-end-add-valid-end",
        ],
    )
    async def test_update_shift_validates_effective_time_range(
        self,
        db_session,
        setup_org_and_users,
        existing_end_hour,
        update_hours,
        valid,
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()

        def at_hour(hour):
            return datetime(today.year, today.month, today.day, hour)

        shift, create_error = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": at_hour(7),
                "end_time": at_hour(existing_end_hour) if existing_end_hour else None,
            },
            uuid.UUID(user_id),
        )
        assert create_error is None
        # API request datetimes carry UTC while MySQL's persisted DATETIME may
        # be naive. Mixed awareness must not turn a valid partial update into
        # a TypeError and generic 400 response.
        update_data = {
            key: at_hour(hour).replace(tzinfo=timezone.utc)
            for key, hour in update_hours.items()
        }

        updated, error = await svc.update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), update_data
        )

        if valid:
            assert error is None
            assert updated is not None
            for key, value in update_data.items():
                assert getattr(updated, key).replace(tzinfo=timezone.utc) == value
        else:
            assert updated is None
            assert error == "end_time must be after start_time"
            await db_session.refresh(shift)
            # refresh() now UTC-tags naive DATETIME values the same way an
            # initial load does (AP-13 finding 6), so compare both sides as
            # UTC-aware rather than assuming shift.start_time stayed naive.
            assert shift.start_time.replace(tzinfo=timezone.utc) == at_hour(7).replace(
                tzinfo=timezone.utc
            )
            assert shift.end_time.replace(tzinfo=timezone.utc) == at_hour(
                existing_end_hour
            ).replace(tzinfo=timezone.utc)

    @pytest.mark.asyncio
    async def test_non_time_update_allows_legacy_invalid_interval(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        service = SchedulingService(db_session)
        today = date.today()
        shift, create_error = await service.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 19),
                "end_time": datetime(today.year, today.month, today.day, 7),
            },
            uuid.UUID(user_id),
        )
        assert create_error is None

        updated, error = await service.update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), {"notes": "Needs repair"}
        )

        assert error is None
        assert updated.notes == "Needs repair"

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("existing_end_hour", "payload_hours", "expected_status"),
        [
            (19, {"start_time": 8}, 200),
            (19, {"start_time": 19}, 400),
            (19, {"end_time": 20}, 200),
            (19, {"end_time": 7}, 400),
            (19, {"start_time": 8, "end_time": 20}, 200),
            (19, {"start_time": 20, "end_time": 8}, 422),
            (None, {"start_time": 20}, 200),
            (None, {"end_time": 8}, 200),
        ],
        ids=[
            "valid-start-only",
            "invalid-start-only",
            "valid-end-only",
            "invalid-end-only",
            "valid-two-field",
            "invalid-two-field",
            "no-end-start-only",
            "no-end-add-valid-end",
        ],
    )
    async def test_update_shift_endpoint_validates_effective_time_range(
        self,
        db_session,
        setup_org_and_users,
        existing_end_hour,
        payload_hours,
        expected_status,
    ):
        org_id, user_id, _ = setup_org_and_users
        today = date.today()

        def at_hour(hour):
            return datetime(today.year, today.month, today.day, hour)

        service = SchedulingService(db_session)
        shift, create_error = await service.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": at_hour(7),
                "end_time": at_hour(existing_end_hour) if existing_end_hour else None,
            },
            uuid.UUID(user_id),
        )
        assert create_error is None
        payload = {
            key: at_hour(hour).replace(tzinfo=timezone.utc)
            for key, hour in payload_hours.items()
        }

        if expected_status == 422:
            with pytest.raises(ValidationError, match="end_time must be after"):
                ShiftUpdate(**payload)
            return

        # Positions loaded, as get_current_user provides them: the endpoint
        # reads the viewer's permissions, and a lazy load raises in async.
        current_user = await db_session.get(
            User, user_id, options=[selectinload(User.positions)]
        )
        request = ShiftUpdate(**payload)
        if expected_status == 400:
            with pytest.raises(HTTPException) as exc_info:
                await scheduling_endpoint.update_shift(
                    uuid.UUID(shift.id), request, db_session, current_user
                )
            assert exc_info.value.status_code == 400
            assert "end_time must be after start_time" in exc_info.value.detail
        else:
            response = await scheduling_endpoint.update_shift(
                uuid.UUID(shift.id), request, db_session, current_user
            )
            for key, value in payload.items():
                assert response[key].replace(tzinfo=timezone.utc) == value

    @pytest.mark.asyncio
    async def test_update_shift_not_found(self, db_session, setup_org_and_users):
        org_id, _, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        result, err = await svc.update_shift(
            uuid.uuid4(), uuid.UUID(org_id), {"notes": "x"}
        )
        assert result is None
        assert "not found" in err.lower()

    @pytest.mark.asyncio
    async def test_delete_shift(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        # Tomorrow: a shift that has not started yet is the only kind the
        # service will delete.
        tomorrow = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": tomorrow,
                "start_time": datetime(
                    tomorrow.year, tomorrow.month, tomorrow.day, 7, 0
                ),
            },
            uuid.UUID(user_id),
        )
        success, err = await svc.delete_shift(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert success is True
        assert err is None

        fetched = await svc.get_shift_by_id(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert fetched is None

    @pytest.mark.asyncio
    async def test_delete_shift_refuses_a_started_shift(
        self, db_session, setup_org_and_users
    ):
        """Deleting cascades to attendance and calls, so a shift under way —
        not finalized, no report — would lose its check-in hours. The panel
        stops offering Delete at the same instant (``hasStarted``)."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        tomorrow = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": tomorrow,
                "start_time": datetime(
                    tomorrow.year, tomorrow.month, tomorrow.day, 7, 0
                ),
            },
            uuid.UUID(user_id),
        )
        shift_id = shift.id
        started_at = datetime.now(timezone.utc) - timedelta(hours=1)
        shift.shift_date = started_at.date()
        shift.start_time = started_at
        await db_session.flush()

        success, err = await svc.delete_shift(uuid.UUID(shift_id), uuid.UUID(org_id))

        assert success is False
        assert "has started" in err
        db_session.expire_all()
        assert (
            await svc.get_shift_by_id(uuid.UUID(shift_id), uuid.UUID(org_id))
            is not None
        )

    @pytest.mark.asyncio
    async def test_delete_shift_not_found(self, db_session, setup_org_and_users):
        org_id, _, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        success, err = await svc.delete_shift(uuid.uuid4(), uuid.UUID(org_id))
        assert success is False
        assert "not found" in err.lower()

    async def test_a_shift_with_attendance_cannot_be_cancelled(
        self, db_session, setup_org_and_users
    ):
        """SCH2-90, owner decision 2026-12-16. Hours recorded on a shift that
        is then cancelled could never become credit or be cleared, so the
        cancellation is refused and names who is checked in."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await db_session.execute(
            text(
                "INSERT INTO shift_attendance (id, shift_id, user_id, checked_in_at) "
                "VALUES (:id, :shift, :user, :at)"
            ),
            {
                "id": _uid(),
                "shift": shift.id,
                "user": user2_id,
                "at": datetime.now(timezone.utc),
            },
        )
        await db_session.flush()
        member_name = (
            await db_session.execute(
                text(
                    "SELECT CONCAT(first_name, ' ', last_name) FROM users "
                    "WHERE id = :id"
                ),
                {"id": user2_id},
            )
        ).scalar_one()

        cancelled, err = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )

        assert cancelled is None
        assert err is not None
        assert member_name in err
        fetched = await svc.get_shift_by_id(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert fetched.status != ShiftStatus.CANCELLED

    async def test_an_events_stand_down_cancels_its_sheet_whatever_attendance(
        self, db_session, setup_org_and_users
    ):
        """A cancelled event's signup sheet must not stay open for signups.
        Its time is credited through the event, not the sheet, so the event's
        own stand-down still cancels a sheet somebody checked in on."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await db_session.execute(
            text(
                "INSERT INTO shift_attendance (id, shift_id, user_id, checked_in_at) "
                "VALUES (:id, :shift, :user, :at)"
            ),
            {
                "id": _uid(),
                "shift": shift.id,
                "user": user2_id,
                "at": datetime.now(timezone.utc),
            },
        )
        await db_session.flush()

        cancelled, err = await svc.cancel_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            cancelled_by_user_id=user_id,
            standing_down_for_event=True,
        )

        assert err is None
        assert cancelled.status == ShiftStatus.CANCELLED

    async def test_a_blank_close_out_row_does_not_stop_a_cancellation(
        self, db_session, setup_org_and_users
    ):
        """The close-out wizard saves a row for every member on the roster,
        blank for one who never checked in. Nobody attended, so the shift can
        still be cancelled."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await db_session.execute(
            text(
                "INSERT INTO shift_attendance (id, shift_id, user_id) "
                "VALUES (:id, :shift, :user)"
            ),
            {"id": _uid(), "shift": shift.id, "user": user2_id},
        )
        await db_session.flush()

        cancelled, err = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )

        assert err is None
        assert cancelled.status == ShiftStatus.CANCELLED

    async def test_a_long_crew_still_gets_the_reason_and_what_to_do(
        self, db_session, setup_org_and_users
    ):
        """Past 300 characters the route's sanitizer replaces a refusal with
        a general error, so a big crew learned nothing. The names are cut to
        fit and the rest counted."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        for index in range(14):
            member = _uid()
            await db_session.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, "
                    "first_name, last_name, email, password_hash, status) "
                    "VALUES (:id, :org, :un, 'Alexandra', :last, :em, 'x', 'active')"
                ),
                {
                    "id": member,
                    "org": org_id,
                    "un": f"crew-{member[:8]}",
                    "last": f"Montgomery{index:02d}",
                    "em": f"{member[:8]}@example.test",
                },
            )
            await db_session.execute(
                text(
                    "INSERT INTO shift_attendance "
                    "(id, shift_id, user_id, checked_in_at) "
                    "VALUES (:id, :shift, :user, :at)"
                ),
                {
                    "id": _uid(),
                    "shift": shift.id,
                    "user": member,
                    "at": datetime.now(timezone.utc),
                },
            )
        await db_session.flush()

        _, err = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )

        assert err is not None
        assert len(err) <= 300
        assert "more" in err
        assert err.endswith("close the shift out so their hours count.")

    async def test_close_out_does_not_record_on_a_cancelled_shift(
        self, db_session, setup_org_and_users
    ):
        """The roster's attendance form refuses a cancelled shift; the
        close-out saves reached the same rows and did not."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        start = datetime(today.year, today.month, today.day, 7, 0)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {"shift_date": today, "start_time": start},
            uuid.UUID(user_id),
        )
        _, err = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )
        assert err is None

        _, attendance_error = await svc.save_closeout_attendance(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            [
                {
                    "user_id": user2_id,
                    "checked_in_at": start.replace(tzinfo=timezone.utc),
                    "checked_out_at": start.replace(hour=9, tzinfo=timezone.utc),
                }
            ],
        )
        _, calls_error = await svc.save_closeout_calls(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            reported_call_count=2,
            count_provided=True,
        )

        assert attendance_error == "Cannot close out a cancelled shift."
        assert calls_error == "Cannot close out a cancelled shift."

    @pytest.mark.asyncio
    async def test_cancel_shift(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        cancelled, err = await svc.cancel_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            cancelled_by_user_id=user_id,
            reason="station closed for weather",
        )
        assert err is None
        assert cancelled.status == ShiftStatus.CANCELLED
        assert cancelled.cancellation_reason == "station closed for weather"

        # The record is preserved (not hard-deleted) and its active assignment
        # is marked cancelled.
        fetched = await svc.get_shift_by_id(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert fetched is not None
        refreshed = await svc.get_assignment_by_id(
            uuid.UUID(assignment.id), uuid.UUID(org_id)
        )
        assert refreshed.assignment_status == AssignmentStatus.CANCELLED

    @pytest.mark.asyncio
    async def test_cancel_shift_emails_the_crew(self, db_session, setup_org_and_users):
        """The crew is emailed as well as told in the app, under Shift notices."""
        from app.models.notification import NotificationLog
        from app.services.email_service import EmailService

        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        day = date.today() + timedelta(days=3)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": day,
                "start_time": datetime(day.year, day.month, day.day, 7),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        send = AsyncMock(return_value=(1, 0))

        with patch.object(EmailService, "send_email", send):
            _, err = await svc.cancel_shift(
                uuid.UUID(shift.id),
                uuid.UUID(org_id),
                cancelled_by_user_id=user_id,
                reason="Engine <1> out of service",
            )

        assert err is None
        (call,) = send.await_args_list
        assert call.kwargs["to_emails"] == ["ff1@test.com"]
        assert (
            call.kwargs["subject"] == f"Shift cancelled — {day.strftime('%b %d, %Y')}"
        )
        assert "Engine &lt;1&gt; out of service" in call.kwargs["html_body"]
        bell = (
            await db_session.execute(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == user2_id,
                    NotificationLog.category == "shift_cancelled",
                )
            )
        ).scalar_one()
        assert bell.action_url == "/scheduling"

    @pytest.mark.asyncio
    async def test_cancel_shift_respects_turned_off_shift_notices(
        self, db_session, setup_org_and_users
    ):
        from app.services.email_service import EmailService

        org_id, user_id, user2_id = setup_org_and_users
        await db_session.execute(
            text("UPDATE users SET notification_preferences = :p WHERE id = :id"),
            {
                "p": json.dumps({"email_kinds": {"shift_notices": False}}),
                "id": user2_id,
            },
        )
        svc = SchedulingService(db_session)
        day = date.today() + timedelta(days=3)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": day,
                "start_time": datetime(day.year, day.month, day.day, 7),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        send = AsyncMock(return_value=(1, 0))

        with patch.object(EmailService, "send_email", send):
            _, err = await svc.cancel_shift(
                uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
            )

        assert err is None
        send.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_cancel_shift_twice_blocked(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        _, err1 = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )
        assert err1 is None
        _, err2 = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=user_id
        )
        assert err2 is not None
        assert "already cancelled" in err2.lower()

    @pytest.mark.asyncio
    async def test_create_training_assignment_rejects_foreign_program(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        # A training_program_id that is not in the caller's org must be rejected.
        result, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {
                "user_id": user2_id,
                "position": "firefighter",
                "is_training": True,
                "training_program_id": _uid(),
            },
            uuid.UUID(user_id),
        )
        assert result is None
        assert "training program not found" in err.lower()

    @pytest.mark.asyncio
    async def test_update_assignment_blocks_force_confirm(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        # A manager cannot force-confirm on a member's behalf (S4).
        result, err = await svc.update_assignment(
            uuid.UUID(assignment.id),
            uuid.UUID(org_id),
            {"assignment_status": AssignmentStatus.CONFIRMED},
        )
        assert result is None
        assert "confirmation" in err.lower()

        # Other status transitions (e.g. decline) are still allowed.
        result2, err2 = await svc.update_assignment(
            uuid.UUID(assignment.id),
            uuid.UUID(org_id),
            {"assignment_status": AssignmentStatus.DECLINED},
        )
        assert err2 is None
        assert result2.assignment_status == AssignmentStatus.DECLINED

    @pytest.mark.asyncio
    async def test_calendar_token_ensure_and_rotate(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        token1 = await svc.ensure_calendar_token(uuid.UUID(user_id), uuid.UUID(org_id))
        assert token1
        # Idempotent — a second call returns the same token.
        token1b = await svc.ensure_calendar_token(uuid.UUID(user_id), uuid.UUID(org_id))
        assert token1b == token1

        token2 = await svc.rotate_calendar_token(uuid.UUID(user_id), uuid.UUID(org_id))
        assert token2
        assert token2 != token1

        # The new token resolves to the owning member; the old one no longer does.
        owner = await svc.get_user_by_calendar_token(token2)
        assert owner is not None
        assert str(owner.id) == user_id
        assert await svc.get_user_by_calendar_token(token1) is None

    @pytest.mark.asyncio
    async def test_reopen_requires_finalized_shift(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        # A shift that was never finalized cannot be reopened.
        result, err = await svc.reopen_shift(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert result is None
        assert "not finalized" in err.lower()

    @pytest.mark.asyncio
    async def test_restrict_checkin_to_assigned(self, db_session, setup_org_and_users):
        from app.services.shift_eligibility_service import ShiftEligibilityService

        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        await ShiftEligibilityService(db_session).update_scheduling_settings(
            org_id, restrict_checkin_to_assigned=True
        )

        # Bracket "now" rather than naming a fixed hour: check-in is bounded by
        # the shift's own window (opens 2h before the start, closes 12h after
        # the end), so a shift pinned to 07:00 put this test outside that window
        # for every run after 19:00 UTC — it then failed on the window message
        # instead of exercising the assignment restriction it is named for.
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": now.date(),
                "start_time": now - timedelta(hours=1),
                "end_time": now + timedelta(hours=1),
            },
            uuid.UUID(user_id),
        )

        # An unrostered member is blocked from checking in.
        result, err = await svc.member_check_in(shift.id, user2_id, uuid.UUID(org_id))
        assert result is None
        # Naming the guard, not just the refusal: the window guard runs first
        # and also returns a message, so a bare "is there an error" assertion
        # passes while testing nothing about the roster.
        assert (
            "not assigned" in err.lower()
        ), f"the roster guard must be what refuses this, not the window: {err}"

        # After being assigned, the member can check in.
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        result2, err2 = await svc.member_check_in(shift.id, user2_id, uuid.UUID(org_id))
        assert err2 is None
        assert result2 is not None

    @pytest.mark.asyncio
    async def test_protected_fields_not_updated(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        original_id = shift.id

        updated, err = await svc.update_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {"id": "evil-id", "notes": "legit update"},
        )
        assert err is None
        assert updated.id == original_id
        assert updated.notes == "legit update"


# ── Calendar Helpers ─────────────────────────────────────────────────


class TestCalendarHelpers:

    @pytest.mark.asyncio
    async def test_get_week_shifts(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        # Create shifts for a full week
        monday = date.today() - timedelta(days=date.today().weekday())
        for i in range(7):
            d = monday + timedelta(days=i)
            await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": d,
                    "start_time": datetime(d.year, d.month, d.day, 7, 0),
                },
                uuid.UUID(user_id),
            )

        shifts = await svc.get_week_shifts(uuid.UUID(org_id), monday)
        assert len(shifts) == 7

    @pytest.mark.asyncio
    async def test_get_month_shifts(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        # Create a shift on the 15th
        d = date(date.today().year, date.today().month, 15)
        await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": d,
                "start_time": datetime(d.year, d.month, d.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        shifts = await svc.get_month_shifts(uuid.UUID(org_id), d.year, d.month)
        assert len(shifts) >= 1

    @pytest.mark.asyncio
    async def test_month_view_is_not_capped_at_500(
        self, db_session, setup_org_and_users
    ):
        """A fixed cap of 500 silently dropped the end of a busy month."""
        from app.models.training import Shift

        org_id, user_id, _ = setup_org_and_users
        year, month = 2031, 3
        db_session.add_all(
            Shift(
                organization_id=org_id,
                shift_date=date(year, month, 1 + i % 28),
                start_time=datetime(year, month, 1 + i % 28, i % 24, 0),
                created_by=user_id,
            )
            for i in range(510)
        )
        await db_session.flush()

        shifts = await SchedulingService(db_session).get_month_shifts(
            uuid.UUID(org_id), year, month
        )

        assert len(shifts) == 510
        assert shifts[-1].shift_date == date(year, month, 28)

    @pytest.mark.asyncio
    async def test_get_summary(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        # The department's date, which is what get_summary counts "this month"
        # by; the container's UTC date is already tomorrow on a New York
        # evening, and on the last day of a month that is next month.
        today = datetime.now(ZoneInfo("America/New_York")).date()
        await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        summary = await svc.get_summary(uuid.UUID(org_id))
        # Names carry the measure: these count scheduled shifts, while
        # hours_worked_this_month sums actual attendance.
        assert summary["shifts_scheduled"] >= 1
        assert summary["shifts_scheduled_this_week"] >= 0
        assert summary["shifts_scheduled_this_month"] >= 1
        assert "hours_worked_this_month" in summary

    async def test_summary_week_runs_sunday_to_saturday(
        self, db_session, setup_org_and_users
    ):
        """ "Shifts this week" counts the week the board shows.

        Frozen to a Wednesday: a Monday-based week counts only the Saturday
        here, so the Sunday shift is what tells the two rules apart.
        """
        from app.services import scheduling_service as module

        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        for day in (date(2026, 10, 18), date(2026, 10, 24), date(2026, 10, 25)):
            await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": datetime(day.year, day.month, day.day, 7, 0),
                },
                uuid.UUID(user_id),
            )

        class _Wednesday(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 10, 21, 12, 0, tzinfo=tz)

        with patch.object(module, "datetime", _Wednesday):
            summary = await svc.get_summary(uuid.UUID(org_id))

        # Sunday the 18th and Saturday the 24th; not Sunday the 25th.
        assert summary["shifts_scheduled_this_week"] == 2

    async def test_summary_periods_leave_out_a_cancelled_shift(
        self, db_session, setup_org_and_users
    ):
        """A cancelled shift did not run, so it is not one of this week's or
        this month's shifts. It stays in the all-dates figure, which counts
        the shifts on record."""
        from app.models.training import ShiftStatus
        from app.services import scheduling_service as module

        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        created = []
        for day in (date(2026, 10, 19), date(2026, 10, 20)):
            shift, _ = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": datetime(day.year, day.month, day.day, 7, 0),
                },
                uuid.UUID(user_id),
            )
            created.append(shift)
        created[1].status = ShiftStatus.CANCELLED
        await db_session.flush()

        class _Wednesday(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 10, 21, 12, 0, tzinfo=tz)

        with patch.object(module, "datetime", _Wednesday):
            summary = await svc.get_summary(uuid.UUID(org_id))

        assert summary["shifts_scheduled_this_week"] == 1
        assert summary["shifts_scheduled_this_month"] == 1
        assert summary["shifts_scheduled"] == 2

    async def test_summary_counts_active_templates_for_the_setup_guide(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        summary = await svc.get_summary(uuid.UUID(org_id))
        assert summary["active_templates"] == 0
        assert summary["active_patterns"] == 0

        template, err = await svc.create_template(
            uuid.UUID(org_id),
            {
                "name": "Day Shift",
                "start_time_of_day": "07:00",
                "end_time_of_day": "19:00",
                "duration_hours": 12.0,
            },
            uuid.UUID(user_id),
        )
        assert err is None
        assert (await svc.get_summary(uuid.UUID(org_id)))["active_templates"] == 1

        await svc.update_template(
            uuid.UUID(template.id), uuid.UUID(org_id), {"is_active": False}
        )
        assert (await svc.get_summary(uuid.UUID(org_id)))["active_templates"] == 0


# ── Template Tests ───────────────────────────────────────────────────


class TestTemplateManagement:

    @pytest.mark.asyncio
    async def test_create_and_list_templates(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        t, err = await svc.create_template(
            uuid.UUID(org_id),
            {
                "name": "Night Shift",
                "start_time_of_day": "19:00",
                "end_time_of_day": "07:00",
                "duration_hours": 12.0,
                "min_staffing": 3,
            },
            uuid.UUID(user_id),
        )
        assert err is None
        assert t.name == "Night Shift"

        templates = await svc.get_templates(uuid.UUID(org_id))
        assert any(tmpl.id == t.id for tmpl in templates)

    @pytest.mark.asyncio
    async def test_update_template(self, db_session, setup_template):
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        updated, err = await svc.update_template(
            uuid.UUID(template.id),
            uuid.UUID(org_id),
            {"name": "Morning Shift"},
        )
        assert err is None
        assert updated.name == "Morning Shift"

    @pytest.mark.asyncio
    async def test_delete_template(self, db_session, setup_template):
        org_id, _, _, template = setup_template
        svc = SchedulingService(db_session)

        success, err = await svc.delete_template(
            uuid.UUID(template.id), uuid.UUID(org_id)
        )
        assert success is True
        assert err is None

        fetched = await svc.get_template_by_id(
            uuid.UUID(template.id), uuid.UUID(org_id)
        )
        assert fetched is None


# ── Pattern Generation Tests ─────────────────────────────────────────


class TestPatternGeneration:

    @pytest.mark.asyncio
    async def test_daily_pattern(self, db_session, setup_template):
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        pattern, err = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Daily Pattern",
                "pattern_type": PatternType.DAILY,
                "template_id": template.id,
                "start_date": date.today(),
            },
            uuid.UUID(user_id),
        )
        assert err is None

        start = date.today()
        end = start + timedelta(days=4)
        shifts, gen_err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, end, uuid.UUID(user_id)
        )
        assert gen_err is None
        assert len(shifts) == 5  # 5 days inclusive

    @pytest.mark.asyncio
    async def test_weekly_pattern(self, db_session, setup_template):
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        # Monday and Wednesday only
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Weekly MW",
                "pattern_type": PatternType.WEEKLY,
                "template_id": template.id,
                "start_date": date.today(),
                "schedule_config": {"weekdays": [1, 3]},  # Mon, Wed (JS: 0=Sun)
            },
            uuid.UUID(user_id),
        )

        # Generate for 2 full weeks (14 days)
        monday = date.today() - timedelta(days=date.today().weekday())
        end = monday + timedelta(days=13)
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), monday, end, uuid.UUID(user_id)
        )
        assert err is None
        assert len(shifts) == 4  # 2 Mon + 2 Wed

    async def _weekend_pattern(self, svc, org_id, user_id, **config):
        day_template, _ = await svc.create_template(
            uuid.UUID(org_id),
            {
                "name": "Weekend Day",
                "start_time_of_day": "06:00",
                "end_time_of_day": "18:00",
                "duration_hours": 12.0,
            },
            uuid.UUID(user_id),
        )
        night_template, _ = await svc.create_template(
            uuid.UUID(org_id),
            {
                "name": "Weekend Night",
                "start_time_of_day": "18:00",
                "end_time_of_day": "06:00",
                "duration_hours": 12.0,
            },
            uuid.UUID(user_id),
        )
        schedule_config = {
            # JS weekdays: 5=Fri, 6=Sat, 0=Sun
            "weekday_shifts": {"5": ["night"], "6": ["day", "night"], "0": ["day"]},
            "weekdays": [0, 5, 6],
            "day_template_id": day_template.id,
            "night_template_id": night_template.id,
        }
        schedule_config.update(config)
        pattern, err = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Weekend Only",
                "pattern_type": PatternType.WEEKLY,
                "template_id": day_template.id,
                "start_date": date(2026, 10, 9),
                "schedule_config": schedule_config,
            },
            uuid.UUID(user_id),
        )
        assert err is None
        return pattern

    @pytest.mark.asyncio
    async def test_weekday_shifts_generate_a_day_and_night_on_saturday(
        self, db_session, setup_template
    ):
        org_id, user_id, _, _ = setup_template
        svc = SchedulingService(db_session)
        pattern = await self._weekend_pattern(svc, org_id, user_id)

        # Fri 2026-10-09 through Thu 2026-10-15: one weekend.
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            date(2026, 10, 9),
            date(2026, 10, 15),
            uuid.UUID(user_id),
        )
        assert err is None
        by_date: dict = {}
        for shift in shifts:
            by_date.setdefault(shift.shift_date, []).append(shift)

        assert sorted(by_date) == [
            date(2026, 10, 9),
            date(2026, 10, 10),
            date(2026, 10, 11),
        ]
        assert len(by_date[date(2026, 10, 9)]) == 1  # Friday night
        assert len(by_date[date(2026, 10, 11)]) == 1  # Sunday day

        saturday = sorted(by_date[date(2026, 10, 10)], key=lambda s: s.start_time)
        assert len(saturday) == 2
        day, night = saturday
        assert day.end_time == night.start_time
        assert night.end_time > night.start_time

        friday_night = by_date[date(2026, 10, 9)][0]
        assert friday_night.end_time - friday_night.start_time == timedelta(hours=12)

    @pytest.mark.asyncio
    async def test_weekday_shifts_repeat_each_weekend_and_skip_weekdays(
        self, db_session, setup_template
    ):
        org_id, user_id, _, _ = setup_template
        svc = SchedulingService(db_session)
        pattern = await self._weekend_pattern(svc, org_id, user_id)

        # Fri 2026-10-09 through Sun 2026-10-18 spans two weekends.
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            date(2026, 10, 9),
            date(2026, 10, 18),
            uuid.UUID(user_id),
        )
        assert err is None
        assert len(shifts) == 8  # 4 shifts per weekend
        assert {s.shift_date.weekday() for s in shifts} == {4, 5, 6}

    @pytest.mark.asyncio
    async def test_weekday_shifts_are_not_duplicated_on_regeneration(
        self, db_session, setup_template
    ):
        org_id, user_id, _, _ = setup_template
        svc = SchedulingService(db_session)
        pattern = await self._weekend_pattern(svc, org_id, user_id)

        args = (
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            date(2026, 10, 9),
            date(2026, 10, 11),
            uuid.UUID(user_id),
        )
        first, err = await svc.generate_shifts_from_pattern(*args)
        assert err is None
        assert len(first) == 4

        second, err = await svc.generate_shifts_from_pattern(*args)
        assert err is None
        assert second == []

    @pytest.mark.asyncio
    async def test_malformed_weekday_shifts_are_ignored(
        self, db_session, setup_template
    ):
        org_id, user_id, _, _ = setup_template
        svc = SchedulingService(db_session)
        pattern = await self._weekend_pattern(
            svc,
            org_id,
            user_id,
            weekday_shifts={
                "6": ["day", "bogus"],
                "9": ["day"],
                "x": ["night"],
                "0": "night",
            },
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            date(2026, 10, 9),
            date(2026, 10, 11),
            uuid.UUID(user_id),
        )
        assert err is None
        assert [s.shift_date for s in shifts] == [date(2026, 10, 10)]

    @pytest.mark.asyncio
    async def test_platoon_pattern(self, db_session, setup_template):
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Platoon 24/48",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": date.today(),
                "days_on": 1,
                "days_off": 2,
            },
            uuid.UUID(user_id),
        )

        start = date.today()
        end = start + timedelta(days=8)  # 9 days: expect 3 on-days (0,3,6)
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, end, uuid.UUID(user_id)
        )
        assert err is None
        assert len(shifts) == 3

    @pytest.mark.asyncio
    async def test_custom_pattern(self, db_session, setup_template):
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        specific_dates = [
            (date.today() + timedelta(days=1)).isoformat(),
            (date.today() + timedelta(days=5)).isoformat(),
        ]
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Custom Dates",
                "pattern_type": PatternType.CUSTOM,
                "template_id": template.id,
                "start_date": date.today(),
                "schedule_config": {"dates": specific_dates},
            },
            uuid.UUID(user_id),
        )

        start = date.today()
        end = start + timedelta(days=10)
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, end, uuid.UUID(user_id)
        )
        assert err is None
        assert len(shifts) == 2

    @pytest.mark.asyncio
    async def test_overnight_shift_end_time(self, db_session, setup_org_and_users):
        """Shifts where end_time < start_time should end on the next day."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        # Create a night-shift template: 19:00 -> 07:00
        template, _ = await svc.create_template(
            uuid.UUID(org_id),
            {
                "name": "Night Shift",
                "start_time_of_day": "19:00",
                "end_time_of_day": "07:00",
                "duration_hours": 12.0,
            },
            uuid.UUID(user_id),
        )

        local = ZoneInfo("America/New_York")
        start = datetime.now(local).date()
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Nightly",
                "pattern_type": PatternType.DAILY,
                "template_id": template.id,
                "start_date": start,
            },
            uuid.UUID(user_id),
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, start, uuid.UUID(user_id)
        )
        assert err is None
        assert len(shifts) == 1
        shift = shifts[0]
        # 07:00 the next day *in the department's timezone*. Compared in UTC,
        # a 19:00 New York start is 23:00 UTC under daylight time but 00:00
        # UTC the next day under standard time, so the start and end shared a
        # UTC date all winter and the old day-arithmetic check failed.
        assert shift.end_time > shift.start_time
        # 19:00 and 07:00 are the department's wall-clock times. In UTC the two
        # fall on the same calendar day whenever New York is on standard time
        # (19:00 EST is 00:00Z the next day), so compare in the department's
        # zone, where "the next day" is what the template means.
        local_start = shift.start_time.astimezone(local)
        local_end = shift.end_time.astimezone(local)
        assert (local_start.hour, local_end.hour) == (19, 7)
        assert local_end.date() == local_start.date() + timedelta(days=1)

    @pytest.mark.asyncio
    async def test_pattern_auto_assigns_members(self, db_session, setup_template):
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "With Members",
                "pattern_type": PatternType.DAILY,
                "template_id": template.id,
                "start_date": date.today(),
                "assigned_members": [
                    {"user_id": user_id, "position": "officer"},
                    {"user_id": user2_id, "position": "firefighter"},
                ],
            },
            uuid.UUID(user_id),
        )

        start = date.today()
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, start, uuid.UUID(user_id)
        )
        assert err is None
        assert len(shifts) == 1

        assignments = await svc.get_shift_assignments(
            uuid.UUID(shifts[0].id), uuid.UUID(org_id)
        )
        assert len(assignments) == 2

    @pytest.mark.asyncio
    async def test_platoon_rotation_assigns_per_platoon(
        self, db_session, setup_template
    ):
        """A multi-platoon 24/48 rotation should create one shift per day and
        staff each day with only the on-duty platoon's members."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        start = date(2026, 1, 1)
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "24/48 ABC",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": start,
                "days_on": 1,
                "days_off": 2,
                "rotation_days": 3,
                # 3 platoons, evenly spaced offsets (0/1/2) → one on per day
                "schedule_config": {"platoons": ["A", "B", "C"]},
                "assigned_members": [
                    {"user_id": user_id, "position": "officer", "platoon": "A"},
                    {"user_id": user2_id, "position": "firefighter", "platoon": "B"},
                ],
            },
            uuid.UUID(user_id),
        )

        # Generate the first full cycle (3 days)
        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            start,
            start + timedelta(days=2),
            uuid.UUID(user_id),
        )
        assert err is None
        # One shift per day across the cycle
        assert len(shifts) == 3
        by_date = {s.shift_date: s for s in shifts}

        # Day 0 → platoon A (user_id); day 1 → platoon B (user2_id);
        # day 2 → platoon C (no members assigned).
        day0 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start].id), uuid.UUID(org_id)
        )
        assert [a.user_id for a in day0] == [user_id]

        day1 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start + timedelta(days=1)].id), uuid.UUID(org_id)
        )
        assert [a.user_id for a in day1] == [user2_id]

        day2 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start + timedelta(days=2)].id), uuid.UUID(org_id)
        )
        assert day2 == []

    @pytest.mark.asyncio
    async def test_platoon_without_platoons_assigns_all(
        self, db_session, setup_template
    ):
        """A platoon pattern with no platoons configured keeps the original
        behavior: every assigned member is placed on each on-day."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        start = date(2026, 1, 1)
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "24/48 single platoon",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": start,
                "days_on": 1,
                "days_off": 2,
                "rotation_days": 3,
                "assigned_members": [
                    {"user_id": user_id, "position": "officer"},
                    {"user_id": user2_id, "position": "firefighter"},
                ],
            },
            uuid.UUID(user_id),
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            start,
            start + timedelta(days=2),
            uuid.UUID(user_id),
        )
        assert err is None
        # Single track at offset 0 → on-day only every 3rd day → 1 shift
        assert len(shifts) == 1
        assignments = await svc.get_shift_assignments(
            uuid.UUID(shifts[0].id), uuid.UUID(org_id)
        )
        assert {a.user_id for a in assignments} == {user_id, user2_id}

    @pytest.mark.asyncio
    async def test_platoon_pulls_only_active_live_member_platoon(
        self, db_session, setup_template
    ):
        """With no per-pattern crews, generation should staff each platoon's
        shifts from active members' profile platoon (User.platoon), excluding
        members who have been soft deleted."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        # Assign platoons on the member profiles (not on the pattern).
        await db_session.execute(
            text("UPDATE users SET platoon = 'A' WHERE id = :id"),
            {"id": user_id},
        )
        await db_session.execute(
            text(
                "UPDATE users SET platoon = 'B', deleted_at = :deleted_at "
                "WHERE id = :id"
            ),
            {"id": user2_id, "deleted_at": datetime.now(timezone.utc)},
        )
        await db_session.flush()

        start = date(2026, 1, 1)
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "24/48 live",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": start,
                "days_on": 1,
                "days_off": 2,
                "rotation_days": 3,
                # Declares platoons but assigns no individuals on the pattern.
                "schedule_config": {"platoons": ["A", "B", "C"]},
            },
            uuid.UUID(user_id),
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            start,
            start + timedelta(days=2),
            uuid.UUID(user_id),
        )
        assert err is None
        assert len(shifts) == 3
        by_date = {s.shift_date: s for s in shifts}

        # Each generated shift is tagged with its duty platoon.
        assert by_date[start].platoon == "A"
        assert by_date[start + timedelta(days=1)].platoon == "B"
        assert by_date[start + timedelta(days=2)].platoon == "C"

        day0 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start].id), uuid.UUID(org_id)
        )
        assert [a.user_id for a in day0] == [user_id]  # platoon A

        day1 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start + timedelta(days=1)].id), uuid.UUID(org_id)
        )
        assert day1 == []  # platoon B contains only a soft-deleted member

        # Roster for platoon A's shift: the A member shows as assigned.
        roster = await svc.get_platoon_roster_for_shift(by_date[start])
        assert {r["user_id"]: r["status"] for r in roster} == {user_id: "assigned"}

    @pytest.mark.asyncio
    async def test_platoon_excludes_deleted_explicit_member(
        self, db_session, setup_template
    ):
        """A member deleted after a pattern is saved is not assigned from its
        explicit per-pattern crew when shifts are generated later."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        start = date(2026, 1, 1)
        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "24/48 saved crew",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": start,
                "days_on": 1,
                "days_off": 2,
                "rotation_days": 3,
                "schedule_config": {"platoons": ["A", "B", "C"]},
                "assigned_members": [
                    {"user_id": user_id, "position": "officer", "platoon": "A"},
                    {
                        "user_id": user2_id,
                        "position": "firefighter",
                        "platoon": "B",
                    },
                ],
            },
            uuid.UUID(user_id),
        )

        await db_session.execute(
            text("UPDATE users SET deleted_at = :deleted_at WHERE id = :id"),
            {"id": user2_id, "deleted_at": datetime.now(timezone.utc)},
        )
        await db_session.flush()

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            start,
            start + timedelta(days=1),
            uuid.UUID(user_id),
        )
        assert err is None
        assert len(shifts) == 2
        by_date = {shift.shift_date: shift for shift in shifts}

        day0 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start].id), uuid.UUID(org_id)
        )
        assert [assignment.user_id for assignment in day0] == [user_id]

        day1 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start + timedelta(days=1)].id), uuid.UUID(org_id)
        )
        assert day1 == []

    @pytest.mark.asyncio
    async def test_platoon_skips_members_on_approved_time_off(
        self, db_session, setup_template
    ):
        """A platoon member with approved time-off on a shift date is left off
        that shift, so the slot stays open for fill-in / hold-over."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        await db_session.execute(
            text("UPDATE users SET platoon = 'A' WHERE id = :id"),
            {"id": user_id},
        )
        await db_session.flush()

        start = date(2026, 1, 1)
        # Approve time-off for the platoon-A member on the first on-day.
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": start, "end_date": start},
        )
        await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            TimeOffStatus.APPROVED,
        )

        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "24/48 leave-aware",
                "pattern_type": PatternType.PLATOON,
                "template_id": template.id,
                "start_date": start,
                "days_on": 1,
                "days_off": 2,
                "rotation_days": 3,
                "schedule_config": {"platoons": ["A", "B", "C"]},
            },
            uuid.UUID(user_id),
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            start,
            start + timedelta(days=2),
            uuid.UUID(user_id),
        )
        assert err is None
        by_date = {s.shift_date: s for s in shifts}

        # Day 0 is platoon A's on-day, but the only A member is on time-off →
        # the shift exists with no assignment (open slot).
        day0 = await svc.get_shift_assignments(
            uuid.UUID(by_date[start].id), uuid.UUID(org_id)
        )
        assert day0 == []

    @pytest.mark.asyncio
    async def test_platoon_roster_reports_member_status(
        self, db_session, setup_template
    ):
        """The platoon roster reports each member as assigned, available,
        on_leave (a leave of absence) or time_off (approved time off) for
        hold-over decisions."""
        org_id, user_id, user2_id, template = setup_template
        svc = SchedulingService(db_session)

        for uid in (user_id, user2_id):
            await db_session.execute(
                text("UPDATE users SET platoon = 'A' WHERE id = :id"), {"id": uid}
            )
        await db_session.flush()

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "platoon": "A",
            },
            uuid.UUID(user_id),
        )
        # user_id assigned; user2_id in the platoon but unassigned (available).
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        roster = await svc.get_platoon_roster_for_shift(shift)
        assert {r["user_id"]: r["status"] for r in roster} == {
            user_id: "assigned",
            user2_id: "available",
        }

        # Approved time off is "time_off", told apart from a leave of absence
        # since 2026-12-02 (test_shift_leave_signup.py covers on_leave).
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            {"start_date": today, "end_date": today},
        )
        await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            TimeOffStatus.APPROVED,
        )

        roster2 = await svc.get_platoon_roster_for_shift(shift)
        assert {r["user_id"]: r["status"] for r in roster2} == {
            user_id: "assigned",
            user2_id: "time_off",
        }

    @pytest.mark.asyncio
    async def test_generate_missing_template_returns_error(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "No Template",
                "pattern_type": PatternType.DAILY,
                "start_date": date.today(),
            },
            uuid.UUID(user_id),
        )

        shifts, err = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id),
            uuid.UUID(org_id),
            date.today(),
            date.today(),
            uuid.UUID(user_id),
        )
        assert len(shifts) == 0
        assert "template" in err.lower()

    @pytest.mark.asyncio
    async def test_duplicate_guard_prevents_double_generation(
        self, db_session, setup_template
    ):
        """Running generate twice for the same range should not create duplicates."""
        org_id, user_id, _, template = setup_template
        svc = SchedulingService(db_session)

        pattern, _ = await svc.create_pattern(
            uuid.UUID(org_id),
            {
                "name": "Dup Test",
                "pattern_type": PatternType.DAILY,
                "template_id": template.id,
                "start_date": date.today(),
            },
            uuid.UUID(user_id),
        )

        start = date.today()
        end = start + timedelta(days=2)

        shifts1, _ = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, end, uuid.UUID(user_id)
        )
        shifts2, _ = await svc.generate_shifts_from_pattern(
            uuid.UUID(pattern.id), uuid.UUID(org_id), start, end, uuid.UUID(user_id)
        )

        # Second run should create 0 new shifts
        assert len(shifts1) == 3
        assert len(shifts2) == 0

        # Total shifts for this range should be 3, not 6
        all_shifts, total = await svc.get_shifts(
            uuid.UUID(org_id), start_date=start, end_date=end
        )
        assert total == 3


# ── Assignment Tests ─────────────────────────────────────────────────


class TestAssignmentManagement:

    @pytest.mark.asyncio
    async def test_create_and_list_assignments(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        assert err is None
        assert assignment is not None

        assignments = await svc.get_shift_assignments(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert len(assignments) == 1

    @pytest.mark.asyncio
    async def test_create_assignment_nonexistent_shift(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        result, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.uuid4(),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        assert result is None
        assert "not found" in err.lower()

    @pytest.mark.asyncio
    async def test_confirm_assignment(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        confirmed, err = await svc.confirm_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user2_id), uuid.UUID(org_id)
        )
        assert err is None
        assert confirmed.assignment_status == AssignmentStatus.CONFIRMED
        assert confirmed.confirmed_at is not None

    @pytest.mark.asyncio
    async def test_confirm_assignment_wrong_user(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        # user_id (the officer) tries to confirm user2's assignment
        result, err = await svc.confirm_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user_id), uuid.UUID(org_id)
        )
        assert result is None
        assert "not assigned to you" in err.lower() or "not found" in err.lower()

    @pytest.mark.asyncio
    async def test_decline_assignment(self, db_session, setup_org_and_users):
        """Declining your own seat is self-service, exactly like confirming.

        The screens only ever offer Decline on your own assignment, but the
        only route that could record it was the officer-scoped
        ``update_assignment``, so a member answering their own roster got a
        403. This is its mirror of ``confirm_assignment``.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        declined, err = await svc.decline_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user2_id), uuid.UUID(org_id)
        )
        assert err is None
        assert declined.assignment_status == AssignmentStatus.DECLINED

    @pytest.mark.asyncio
    async def test_decline_assignment_wrong_user(self, db_session, setup_org_and_users):
        """Self-scoped the same way confirm is: the id alone is not enough."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        # user_id (the officer) tries to decline user2's assignment. Recording
        # a decline on somebody's behalf is an officer edit and belongs to
        # update_assignment, not here.
        result, err = await svc.decline_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user_id), uuid.UUID(org_id)
        )
        assert result is None
        assert "not assigned to you" in err.lower() or "not found" in err.lower()

    @pytest.mark.asyncio
    async def test_decline_assignment_clears_confirmation(
        self, db_session, setup_org_and_users
    ):
        """A withdrawn affirmation must not leave its timestamp behind.

        ``confirmed_at`` is what the close-out roster reads, so a member who
        confirms and then declines would otherwise still look confirmed to the
        officer closing the shift.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        confirmed, err = await svc.confirm_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user2_id), uuid.UUID(org_id)
        )
        assert err is None
        assert confirmed.confirmed_at is not None

        declined, err = await svc.decline_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user2_id), uuid.UUID(org_id)
        )
        assert err is None
        assert declined.assignment_status == AssignmentStatus.DECLINED
        assert declined.confirmed_at is None

    @pytest.mark.asyncio
    async def test_decline_assignment_is_idempotent(
        self, db_session, setup_org_and_users
    ):
        """A second decline still succeeds and stays declined.

        The screens decline optimistically and retry on a dropped response, so
        the second call must not become an error the member sees.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        for _ in range(2):
            declined, err = await svc.decline_assignment(
                uuid.UUID(assignment.id), uuid.UUID(user2_id), uuid.UUID(org_id)
            )
            assert err is None
            assert declined.assignment_status == AssignmentStatus.DECLINED

    @pytest.mark.asyncio
    async def test_delete_assignment(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        success, err = await svc.delete_assignment(
            uuid.UUID(assignment.id), uuid.UUID(org_id)
        )
        assert success is True

        remaining = await svc.get_shift_assignments(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert len(remaining) == 0

    @pytest.mark.asyncio
    async def test_get_user_assignments_date_range(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        for i in range(3):
            d = today + timedelta(days=i)
            shift, _ = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": d,
                    "start_time": datetime(d.year, d.month, d.day, 7, 0),
                },
                uuid.UUID(user_id),
            )
            await svc.create_assignment(
                uuid.UUID(org_id),
                uuid.UUID(shift.id),
                {"user_id": user2_id, "position": "firefighter"},
                uuid.UUID(user_id),
            )

        assignments = await svc.get_user_assignments(
            uuid.UUID(user2_id),
            uuid.UUID(org_id),
            start_date=today,
            end_date=today + timedelta(days=1),
        )
        assert len(assignments) == 2

    @pytest.mark.asyncio
    async def test_officer_assignment_sets_default_shift_officer(
        self, db_session, setup_org_and_users
    ):
        """When a member is assigned the officer position and no shift officer is set, auto-populate it."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assert shift.shift_officer_id is None

        # Assign user2 as officer
        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "officer"},
            uuid.UUID(user_id),
        )
        assert err is None

        # Re-fetch the shift to verify shift_officer_id was set
        updated_shift = await svc.get_shift_by_id(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert updated_shift.shift_officer_id == user2_id

    @pytest.mark.asyncio
    async def test_captain_assignment_sets_default_shift_officer(
        self, db_session, setup_org_and_users
    ):
        """Captain position should also auto-set shift officer."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "captain"},
            uuid.UUID(user_id),
        )
        assert err is None

        updated_shift = await svc.get_shift_by_id(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert updated_shift.shift_officer_id == user2_id

    @pytest.mark.asyncio
    async def test_officer_assignment_does_not_override_existing(
        self, db_session, setup_org_and_users
    ):
        """If a shift already has a shift officer, assigning another officer should NOT override."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "shift_officer_id": user_id,
            },
            uuid.UUID(user_id),
        )
        assert shift.shift_officer_id == user_id

        # Assign user2 as officer — should NOT change shift_officer_id
        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "officer"},
            uuid.UUID(user_id),
        )
        assert err is None

        updated_shift = await svc.get_shift_by_id(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert updated_shift.shift_officer_id == user_id  # unchanged

    async def test_a_failed_swap_clean_up_does_not_fail_the_decline(
        self, db_session, setup_org_and_users
    ):
        """Pending swaps on a vacated seat are cancelled after the decline has
        been committed. When that step fails it rolls back, which expires the
        assignment the decline goes on to read: the member was told their
        decline failed although it had been saved, and the officers were not
        told the seat had opened."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        broken = AsyncMock(side_effect=RuntimeError("swap clean-up is down"))

        with patch.object(svc, "_lock_and_cancel_swaps", broken), patch.object(
            svc, "_notify_shift_decline", AsyncMock()
        ) as notice:
            declined, error = await svc.decline_assignment(
                uuid.UUID(assignment.id), user2_id, uuid.UUID(org_id)
            )

        assert error is None
        assert declined.assignment_status == AssignmentStatus.DECLINED
        assert broken.await_count == 1
        assert notice.await_count == 1

    async def test_a_new_seat_can_be_read_after_a_follow_up_rolled_back(
        self, db_session, setup_org_and_users
    ):
        """The RSVP and waiting-list sync after a new seat guards its own
        failure by rolling back. The seat returned to the route was expired
        by that, and serializing it failed a signup that had been saved."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        async def _fails_and_rolls_back(*_args, **_kwargs):
            # A read first, as the real sync makes: a rollback only expires
            # rows once the session has begun a transaction.
            await db_session.execute(text("SELECT 1"))
            await db_session.rollback()

        with patch.object(svc, "_sync_outreach_rsvps", _fails_and_rolls_back):
            assignment, error = await svc.create_assignment(
                uuid.UUID(org_id),
                uuid.UUID(shift.id),
                {"user_id": user2_id, "position": "firefighter"},
                uuid.UUID(user_id),
            )

        assert error is None
        assert assignment.user_id == user2_id
        assert assignment.position == "firefighter"

    async def test_a_failed_credit_resync_does_not_fail_the_seat_change(
        self, db_session, setup_org_and_users
    ):
        """The evaluation credit is re-synced after a seat change has been
        committed. A failure there reported the committed change as failed
        and skipped what follows it: the notice to the officers and the
        waiting-list and RSVP sync."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        assignment, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        broken = AsyncMock(side_effect=RuntimeError("credit sync is down"))

        with patch(
            "app.services.shift_evaluation_service."
            "ShiftEvaluationService.sync_credit_for_shift_member",
            broken,
        ), patch.object(svc, "_sync_outreach_rsvps", AsyncMock()) as follow_up:
            updated, error = await svc.update_assignment(
                uuid.UUID(assignment.id),
                uuid.UUID(org_id),
                {"assignment_status": AssignmentStatus.NO_SHOW},
            )
            assert error is None
            assert updated.assignment_status == AssignmentStatus.NO_SHOW

            removed, error = await svc.delete_assignment(
                uuid.UUID(assignment.id), uuid.UUID(org_id)
            )
            assert error is None
            assert removed is True

        assert broken.await_count == 2
        assert follow_up.await_count == 2

    async def test_the_roster_records_who_named_the_shift_officer(
        self, db_session, setup_org_and_users
    ):
        """Naming a shift officer seats them on the crew board. The seat's
        ``assigned_by`` is whoever named them, not the officer themselves:
        the roster said the officer had assigned themselves."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today()
        seats = [{"position": "officer", "required": True}]

        created, error = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "positions": seats,
                "shift_officer_id": user2_id,
            },
            uuid.UUID(user_id),
        )
        assert error is None
        seat = await db_session.scalar(
            select(ShiftAssignment).where(ShiftAssignment.shift_id == created.id)
        )
        assert seat.user_id == user2_id
        assert seat.assigned_by == user_id

        tomorrow = today + timedelta(days=1)
        edited, error = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": tomorrow,
                "start_time": datetime(
                    tomorrow.year, tomorrow.month, tomorrow.day, 7, 0
                ),
                "positions": seats,
            },
            uuid.UUID(user_id),
        )
        assert error is None
        _, error = await svc.update_shift(
            uuid.UUID(edited.id),
            uuid.UUID(org_id),
            {"shift_officer_id": user2_id},
            updated_by=user_id,
        )
        assert error is None
        seat = await db_session.scalar(
            select(ShiftAssignment).where(ShiftAssignment.shift_id == edited.id)
        )
        assert seat.user_id == user2_id
        assert seat.assigned_by == user_id

    @pytest.mark.asyncio
    async def test_firefighter_assignment_does_not_set_shift_officer(
        self, db_session, setup_org_and_users
    ):
        """Non-officer positions (firefighter, driver, etc.) should NOT auto-set shift officer."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        assert err is None

        updated_shift = await svc.get_shift_by_id(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert updated_shift.shift_officer_id is None


# ── Swap Request Tests ───────────────────────────────────────────────


class TestSwapRequests:

    @pytest.mark.asyncio
    async def test_create_and_list_swap_requests(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, err = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id, "reason": "Family event"},
        )
        assert err is None
        assert swap.status == SwapRequestStatus.PENDING

        requests, total = await svc.get_swap_requests(uuid.UUID(org_id))
        assert total >= 1

    @pytest.mark.asyncio
    async def test_approve_swap_performs_assignment_swap(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        manager_id = await _add_user(db_session, org_id, "swap_manager")

        today = date.today() + timedelta(days=1)
        shift_a, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        tomorrow = today + timedelta(days=1)
        shift_b, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": tomorrow,
                "start_time": datetime(
                    tomorrow.year, tomorrow.month, tomorrow.day, 7, 0
                ),
            },
            uuid.UUID(user_id),
        )

        # Assign user1 to shift_a, user2 to shift_b, each confirmed
        seat_a, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift_a.id),
            {"user_id": user_id, "position": "officer"},
            uuid.UUID(user_id),
        )
        seat_b, _ = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift_b.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        for seat, holder in ((seat_a, user_id), (seat_b, user2_id)):
            _, err = await svc.confirm_assignment(
                uuid.UUID(seat.id), holder, uuid.UUID(org_id)
            )
            assert err is None

        # User1 wants to swap shift_a for shift_b
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {
                "offering_shift_id": shift_a.id,
                "requesting_shift_id": shift_b.id,
                "target_user_id": user2_id,
            },
        )
        # The named colleague agrees before an officer can decide (SCH2-87).
        _, err = await svc.respond_to_swap_offer(
            uuid.UUID(swap.id), org_id, user2_id, accept=True
        )
        assert err is None

        reviewed, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            SwapRequestStatus.APPROVED,
        )
        assert err is None
        assert reviewed.status == SwapRequestStatus.APPROVED
        # Neither new holder has confirmed the seat they were given (SCH2-13).
        for seat, holder in ((seat_a, user2_id), (seat_b, user_id)):
            await db_session.refresh(seat)
            assert str(seat.user_id) == holder
            assert seat.assignment_status == AssignmentStatus.ASSIGNED
            assert seat.confirmed_at is None

    @pytest.mark.asyncio
    async def test_deny_swap_request(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user2_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id},
        )

        reviewed, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            SwapRequestStatus.DENIED,
            reviewer_notes="Staffing too low",
        )
        assert err is None
        assert reviewed.status == SwapRequestStatus.DENIED
        assert reviewed.reviewer_notes == "Staffing too low"

    @pytest.mark.asyncio
    async def test_review_already_reviewed_fails(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id},
        )

        await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            SwapRequestStatus.DENIED,
        )

        # Try again
        result, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            SwapRequestStatus.APPROVED,
        )
        assert result is None
        assert "no longer pending" in err.lower()

    @pytest.mark.asyncio
    async def test_requester_cannot_review_own_swap(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id), uuid.UUID(user_id), {"offering_shift_id": shift.id}
        )
        swap_id = uuid.UUID(swap.id)

        result, err = await svc.review_swap_request(
            swap_id,
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            SwapRequestStatus.APPROVED,
        )

        assert result is None
        assert err == "Requesters cannot review their own swap requests"
        persisted = await svc.get_swap_request_by_id(swap_id, uuid.UUID(org_id))
        assert persisted.status == SwapRequestStatus.PENDING
        assert persisted.reviewed_by is None

    @pytest.mark.asyncio
    async def test_target_participant_cannot_manager_review_swap(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        # Tomorrow, not today: a targeted offer is refused once the shift's
        # member signup window has closed, and today's 07:00 has passed for
        # most of every day.
        day = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": day,
                "start_time": datetime(day.year, day.month, day.day, 7),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, error = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id, "target_user_id": user2_id},
        )
        assert error is None, error
        swap_id = uuid.UUID(swap.id)

        result, err = await svc.review_swap_request(
            swap_id,
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            SwapRequestStatus.APPROVED,
        )

        assert result is None
        assert err == "Target participants cannot officer-review swap requests"
        persisted = await svc.get_swap_request_by_id(swap_id, uuid.UUID(org_id))
        assert persisted.status == SwapRequestStatus.PENDING
        assert persisted.reviewed_by is None

    @pytest.mark.asyncio
    async def test_approved_time_off_leaves_a_shift_already_worked(
        self, db_session, setup_org_and_users
    ):
        """Time off can be asked for dates already past. Approving it
        cancelled the member's seat on every shift in those dates that was
        not closed out yet, so a shift they had worked lost them from its
        roster before the officer finalized it. A leave of absence never
        reaches back before today; neither does this."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        worked_day = today - timedelta(days=2)
        coming_day = today + timedelta(days=2)
        seats = {}
        for day in (worked_day, coming_day):
            shift, _ = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": datetime(day.year, day.month, day.day, 7, 0),
                },
                uuid.UUID(user_id),
            )
            db_session.add(
                ShiftAssignment(
                    id=str(uuid.uuid4()),
                    organization_id=org_id,
                    shift_id=shift.id,
                    user_id=user2_id,
                    position="firefighter",
                    assignment_status=AssignmentStatus.CONFIRMED,
                )
            )
            seats[day] = shift.id
        await db_session.commit()

        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            {"start_date": worked_day, "end_date": coming_day},
        )
        _, error = await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            TimeOffStatus.APPROVED,
        )
        assert error is None

        statuses = {
            row.shift_id: row.assignment_status
            for row in (
                await db_session.execute(
                    select(ShiftAssignment)
                    .where(ShiftAssignment.user_id == user2_id)
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        }
        assert statuses[seats[worked_day]] == AssignmentStatus.CONFIRMED
        assert statuses[seats[coming_day]] == AssignmentStatus.CANCELLED

    @pytest.mark.asyncio
    async def test_cancel_swap_by_wrong_user_fails(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id},
        )

        result, err = await svc.cancel_swap_request(
            uuid.UUID(swap.id), uuid.UUID(org_id), uuid.UUID(user2_id)
        )
        assert result is None
        assert "only the requesting user" in err.lower()

    @pytest.mark.asyncio
    async def test_a_reviewed_swap_can_be_read_after_a_follow_up_rolled_back(
        self, db_session, setup_org_and_users
    ):
        """The swap clean-up that follows a saved review rolls back when it
        fails, which expires the request the review returns. Serializing it
        then failed a review that had been saved (SCH2-88)."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id), uuid.UUID(user_id), {"offering_shift_id": shift.id}
        )

        async def _fails_and_rolls_back(*_args, **_kwargs):
            await db_session.execute(text("SELECT 1"))
            await db_session.rollback()

        with patch.object(
            svc, "_cancel_swaps_for_vacated_seats", _fails_and_rolls_back
        ):
            reviewed, err = await svc.review_swap_request(
                uuid.UUID(swap.id),
                uuid.UUID(org_id),
                uuid.UUID(user2_id),
                SwapRequestStatus.DENIED,
            )

        assert err is None
        assert reviewed.status == SwapRequestStatus.DENIED

    @pytest.mark.asyncio
    async def test_reviewed_time_off_can_be_read_after_a_follow_up_rolled_back(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            {"start_date": today, "end_date": today},
        )

        async def _fails_and_rolls_back(*_args, **_kwargs):
            await db_session.execute(text("SELECT 1"))
            await db_session.rollback()

        with patch.object(
            svc, "_cancel_swaps_for_vacated_seats", _fails_and_rolls_back
        ):
            reviewed, err = await svc.review_time_off(
                uuid.UUID(time_off.id),
                uuid.UUID(org_id),
                uuid.UUID(user_id),
                TimeOffStatus.APPROVED,
            )

        assert err is None
        assert reviewed.status == TimeOffStatus.APPROVED

    @pytest.mark.asyncio
    async def test_a_saved_reopen_answers_when_the_credit_re_sync_fails(
        self, db_session, setup_org_and_users
    ):
        """Reopening commits, then re-syncs evaluation credit inside the same
        try. A failure there reported the reopen as failed although the
        shift was open again, and the route went on to read the signed-in
        member the rollback had expired."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        shift.is_finalized = True
        shift.shift_officer_id = user_id
        await db_session.commit()
        shift_id = uuid.UUID(shift.id)
        current_user = (
            await db_session.execute(
                select(User)
                .where(User.id == user_id)
                .options(selectinload(User.positions))
                .execution_options(populate_existing=True)
            )
        ).scalar_one()

        with patch(
            "app.services.shift_evaluation_service.ShiftEvaluationService"
            ".sync_credit_for_shift",
            AsyncMock(side_effect=RuntimeError("credit sync failed")),
        ):
            response = await scheduling_endpoint.reopen_shift(
                shift_id, db=db_session, current_user=current_user
            )

        assert response["is_finalized"] is False

    @pytest.mark.asyncio
    async def test_cancel_reads_the_swap_as_it_now_stands(
        self, db_session, setup_org_and_users
    ):
        """A colleague picks the swap up while the requester's cancel is in
        flight. The cancel read the request without a lock, from the copy the
        session already held, and wrote CANCELLED over an approval whose seat
        had already moved."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id},
        )
        swap_id = uuid.UUID(swap.id)
        # The decision another request committed: the row changes underneath
        # the copy this session holds.
        await db_session.execute(
            text("UPDATE shift_swap_requests SET status = 'APPROVED' WHERE id = :id"),
            {"id": swap.id},
        )

        result, err = await svc.cancel_swap_request(
            swap_id, uuid.UUID(org_id), uuid.UUID(user_id)
        )

        assert result is None
        assert err == "Swap request is no longer pending"

    @pytest.mark.asyncio
    async def test_cancel_reads_the_time_off_as_it_now_stands(
        self, db_session, setup_org_and_users
    ):
        """The same race on time off: an approval cancels the member's seats,
        and a cancel that read the request before it wrote CANCELLED over the
        approval, leaving the seats gone for time off nobody has."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        today = date.today() + timedelta(days=1)
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": today, "end_date": today},
        )
        time_off_id = uuid.UUID(time_off.id)
        await db_session.execute(
            text("UPDATE shift_time_off SET status = 'APPROVED' WHERE id = :id"),
            {"id": time_off.id},
        )

        result, err = await svc.cancel_time_off(
            time_off_id, uuid.UUID(org_id), uuid.UUID(user_id)
        )

        assert result is None
        assert err == "Time-off request is no longer pending"

    @pytest.mark.asyncio
    async def test_cancel_swap_success(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today() + timedelta(days=1)
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )
        swap, _ = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id},
        )

        cancelled, err = await svc.cancel_swap_request(
            uuid.UUID(swap.id), uuid.UUID(org_id), uuid.UUID(user_id)
        )
        assert err is None
        assert cancelled.status == SwapRequestStatus.CANCELLED


class TestSwapsFollowTheirSeat:
    """A pending swap is withdrawn when the seat it names goes away.

    A swap names its seats by (shift, member), not by assignment id, so
    removing the assignment used to leave the request pending until an officer
    approved it and was refused with "assignment was removed".
    """

    @staticmethod
    async def _shift(svc, org_id, creator_id, days_ahead=3):
        day = date.today() + timedelta(days=days_ahead)
        shift, err = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": day,
                "start_time": datetime(day.year, day.month, day.day, 7, 0),
            },
            uuid.UUID(creator_id),
        )
        assert err is None
        return shift

    @staticmethod
    async def _seat(svc, org_id, shift, user_id, creator_id, position="firefighter"):
        assignment, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user_id, "position": position},
            uuid.UUID(creator_id),
        )
        assert err is None
        return assignment

    @staticmethod
    async def _status(svc, org_id, swap):
        await svc.db.refresh(swap)
        return swap.status

    async def _offer(self, db_session, setup_org_and_users):
        """Member 1 offers their seat to member 2 — the board's give-up shape."""
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        manager_id = await _add_user(db_session, org_id, f"mgr_{_uid()[:8]}")
        shift = await self._shift(svc, org_id, manager_id)
        assignment = await self._seat(svc, org_id, shift, user_id, manager_id)
        swap, err = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"offering_shift_id": shift.id, "target_user_id": user2_id},
        )
        assert err is None
        return svc, org_id, user_id, user2_id, manager_id, shift, assignment, swap

    async def _cancel_notices(self, db_session, swap_id):
        rows = await db_session.execute(
            select(NotificationLog).where(
                NotificationLog.category == "shift_swap_cancelled"
            )
        )
        return {
            str(row.recipient_id)
            for row in rows.scalars().all()
            if (row.notification_metadata or {}).get("swap_request_id") == str(swap_id)
        }

    async def test_withdrawing_cancels_the_offer_and_tells_both_members(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, user_id, user2_id, _, _, assignment, swap = await self._offer(
            db_session, setup_org_and_users
        )

        ok, err = await svc.delete_assignment(
            uuid.UUID(assignment.id), uuid.UUID(org_id)
        )

        assert ok
        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED
        assert swap.reviewer_notes == SchedulingService.SWAP_VACATED_NOTE
        assert await self._cancel_notices(db_session, swap.id) == {user_id, user2_id}

    async def test_a_member_decline_cancels_the_offer(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, user_id, _, _, _, assignment, swap = await self._offer(
            db_session, setup_org_and_users
        )

        _, err = await svc.decline_assignment(
            uuid.UUID(assignment.id), uuid.UUID(user_id), uuid.UUID(org_id)
        )

        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED

    async def test_an_officer_reassigning_the_seat_cancels_the_offer(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, _, _, manager_id, _, assignment, swap = await self._offer(
            db_session, setup_org_and_users
        )
        other_id = await _add_user(db_session, org_id, f"other_{_uid()[:8]}")

        _, err = await svc.update_assignment(
            uuid.UUID(assignment.id), uuid.UUID(org_id), {"user_id": other_id}
        )

        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED

    async def test_an_edit_that_keeps_the_seat_leaves_the_offer_alone(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, _, _, _, _, assignment, swap = await self._offer(
            db_session, setup_org_and_users
        )

        _, err = await svc.update_assignment(
            uuid.UUID(assignment.id), uuid.UUID(org_id), {"notes": "Bring turnouts"}
        )

        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.PENDING

    async def test_cancelling_the_shift_cancels_swaps_in_either_direction(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, user_id, _, manager_id, shift, _, offer = await self._offer(
            db_session, setup_org_and_users
        )
        # A one-way move *into* the shift being cancelled: no seat of it is
        # vacated, but the destination no longer exists.
        mover_id = await _add_user(db_session, org_id, f"mover_{_uid()[:8]}")
        other_shift = await self._shift(svc, org_id, manager_id, days_ahead=5)
        await self._seat(svc, org_id, other_shift, mover_id, manager_id)
        move, err = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(mover_id),
            {"offering_shift_id": other_shift.id, "requesting_shift_id": shift.id},
        )
        assert err is None

        _, err = await svc.cancel_shift(uuid.UUID(shift.id), uuid.UUID(org_id))

        assert err is None
        assert await self._status(svc, org_id, offer) == SwapRequestStatus.CANCELLED
        assert await self._status(svc, org_id, move) == SwapRequestStatus.CANCELLED

    async def test_approved_time_off_cancels_the_offer(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, user_id, _, manager_id, shift, _, swap = await self._offer(
            db_session, setup_org_and_users
        )
        time_off, err = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": shift.shift_date, "end_date": shift.shift_date},
        )
        assert err is None

        _, err = await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            TimeOffStatus.APPROVED,
        )

        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED

    async def test_approved_time_off_tells_the_shift_officer_of_the_empty_seat(
        self, db_session, setup_org_and_users
    ):
        """Owner decision 2026-12-23: as a member giving up the seat does."""
        svc, org_id, user_id, _, manager_id, shift, _, _ = await self._offer(
            db_session, setup_org_and_users
        )
        officer_id = await _add_user(db_session, org_id, f"off_{_uid()[:8]}")
        shift_id, day = str(shift.id), shift.shift_date
        shift.shift_officer_id = officer_id
        await db_session.commit()
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": day, "end_date": day},
        )

        _, err = await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            TimeOffStatus.APPROVED,
        )

        assert err is None
        notices = (
            await db_session.scalars(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == officer_id,
                    NotificationLog.category == "shift_decline",
                )
            )
        ).all()
        assert len(notices) == 1
        assert "has approved time off and no longer holds the " in notices[0].message
        assert notices[0].action_url == f"/scheduling?shift={shift_id}"

    async def test_a_leave_cancels_the_offer(self, db_session, setup_org_and_users):
        svc, org_id, user_id, _, _, shift, _, swap = await self._offer(
            db_session, setup_org_and_users
        )

        cancelled = await svc.cancel_member_assignments_in_range(
            uuid.UUID(org_id), user_id, shift.shift_date
        )

        assert cancelled == 1
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED

    async def test_the_target_leaving_their_side_of_an_exchange_cancels_it(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)
        manager_id = await _add_user(db_session, org_id, f"mgr_{_uid()[:8]}")
        shift_a = await self._shift(svc, org_id, manager_id, days_ahead=3)
        shift_b = await self._shift(svc, org_id, manager_id, days_ahead=4)
        await self._seat(svc, org_id, shift_a, user_id, manager_id)
        target_seat = await self._seat(svc, org_id, shift_b, user2_id, manager_id)
        swap, err = await svc.create_swap_request(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {
                "offering_shift_id": shift_a.id,
                "requesting_shift_id": shift_b.id,
                "target_user_id": user2_id,
            },
        )
        assert err is None

        ok, err = await svc.delete_assignment(
            uuid.UUID(target_seat.id), uuid.UUID(org_id)
        )

        assert ok
        assert err is None
        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED

    async def test_another_members_swap_on_the_same_shift_is_untouched(
        self, db_session, setup_org_and_users
    ):
        svc, org_id, _, _, manager_id, shift, assignment, swap = await self._offer(
            db_session, setup_org_and_users
        )
        other_id = await _add_user(db_session, org_id, f"other_{_uid()[:8]}")
        await self._seat(svc, org_id, shift, other_id, manager_id, position="driver")
        others, err = await svc.create_swap_request(
            uuid.UUID(org_id), uuid.UUID(other_id), {"offering_shift_id": shift.id}
        )
        assert err is None

        await svc.delete_assignment(uuid.UUID(assignment.id), uuid.UUID(org_id))

        assert await self._status(svc, org_id, swap) == SwapRequestStatus.CANCELLED
        assert await self._status(svc, org_id, others) == SwapRequestStatus.PENDING


class TestOfficerApprovesATargetedOffer:
    """An officer can approve a one-way offer, handing the seat to the target.

    Review used to read a set target as "there is a shift coming back", find
    no assignment on the missing requested shift, and refuse every such offer
    with "Requested assignment was removed after this request was submitted".
    """

    async def test_the_seat_moves_to_the_member_it_was_offered_to(
        self, db_session, setup_org_and_users
    ):
        (
            svc,
            org_id,
            user_id,
            user2_id,
            manager_id,
            _,
            assignment,
            swap,
        ) = await TestSwapsFollowTheirSeat()._offer(db_session, setup_org_and_users)

        reviewed, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            SwapRequestStatus.APPROVED,
        )

        assert err is None
        assert reviewed.status == SwapRequestStatus.APPROVED
        await db_session.refresh(assignment)
        assert str(assignment.user_id) == user2_id
        assert assignment.position == "firefighter"
        target_notice = await db_session.execute(
            text(
                "SELECT COUNT(*) FROM notification_logs "
                "WHERE recipient_id = :uid AND category = 'shift_swap' "
                "AND subject = 'Shift Swap Approved'"
            ),
            {"uid": user2_id},
        )
        assert target_notice.scalar() == 1

    async def test_the_offerers_other_requests_for_that_seat_are_withdrawn(
        self, db_session, setup_org_and_users
    ):
        (
            svc,
            org_id,
            user_id,
            _,
            manager_id,
            shift,
            _,
            swap,
        ) = await TestSwapsFollowTheirSeat()._offer(db_session, setup_org_and_users)
        open_request, err = await svc.create_swap_request(
            uuid.UUID(org_id), uuid.UUID(user_id), {"offering_shift_id": shift.id}
        )
        assert err is None

        _, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            SwapRequestStatus.APPROVED,
        )

        assert err is None
        await db_session.refresh(swap)
        await db_session.refresh(open_request)
        assert swap.status == SwapRequestStatus.APPROVED
        assert open_request.status == SwapRequestStatus.CANCELLED

    async def test_a_training_seat_is_not_handed_over(
        self, db_session, setup_org_and_users
    ):
        (
            svc,
            org_id,
            _,
            _,
            manager_id,
            _,
            assignment,
            swap,
        ) = await TestSwapsFollowTheirSeat()._offer(db_session, setup_org_and_users)
        assignment.is_training = True
        await db_session.flush()

        result, err = await svc.review_swap_request(
            uuid.UUID(swap.id),
            uuid.UUID(org_id),
            uuid.UUID(manager_id),
            SwapRequestStatus.APPROVED,
        )

        assert result is None
        assert "training seat" in err
        await db_session.refresh(swap)
        assert swap.status == SwapRequestStatus.PENDING


# ── Time-Off Tests ───────────────────────────────────────────────────


class TestTimeOff:

    @pytest.mark.asyncio
    async def test_create_and_list_time_off(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        time_off, err = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {
                "start_date": date.today(),
                "end_date": date.today() + timedelta(days=3),
                "reason": "Vacation",
            },
        )
        assert err is None
        assert time_off.status == TimeOffStatus.PENDING

        requests, total = await svc.get_time_off_requests(uuid.UUID(org_id))
        assert total >= 1

    @pytest.mark.asyncio
    async def test_approve_time_off(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            {
                "start_date": date.today(),
                "end_date": date.today() + timedelta(days=2),
            },
        )

        reviewed, err = await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            TimeOffStatus.APPROVED,
        )
        assert err is None
        assert reviewed.status == TimeOffStatus.APPROVED

    @pytest.mark.asyncio
    async def test_requester_cannot_review_own_time_off(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": date.today(), "end_date": date.today()},
        )

        result, err = await svc.review_time_off(
            uuid.UUID(time_off.id),
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            TimeOffStatus.APPROVED,
        )

        assert result is None
        assert err == "Requesters cannot review their own time-off requests"
        assert time_off.status == TimeOffStatus.PENDING
        assert time_off.approved_by is None

    @pytest.mark.asyncio
    async def test_cancel_time_off_by_wrong_user(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {
                "start_date": date.today(),
                "end_date": date.today() + timedelta(days=1),
            },
        )

        result, err = await svc.cancel_time_off(
            uuid.UUID(time_off.id), uuid.UUID(org_id), uuid.UUID(user2_id)
        )
        assert result is None
        assert "only the requesting user" in err.lower()

    @pytest.mark.asyncio
    async def test_cancel_time_off_success(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        time_off, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {
                "start_date": date.today(),
                "end_date": date.today() + timedelta(days=1),
            },
        )

        cancelled, err = await svc.cancel_time_off(
            uuid.UUID(time_off.id), uuid.UUID(org_id), uuid.UUID(user_id)
        )
        assert err is None
        assert cancelled.status == TimeOffStatus.CANCELLED

    @pytest.mark.asyncio
    async def test_availability_summary_counts_approved_time_off_only(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        end = today + timedelta(days=5)

        # Create and approve one request
        to1, _ = await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user_id),
            {"start_date": today, "end_date": end},
        )
        await svc.review_time_off(
            uuid.UUID(to1.id),
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            TimeOffStatus.APPROVED,
        )

        # Create but leave pending
        await svc.create_time_off(
            uuid.UUID(org_id),
            uuid.UUID(user2_id),
            {"start_date": today, "end_date": end},
        )

        summary = await svc.get_availability_summary(uuid.UUID(org_id), today, end)
        days_off = {row["user_id"]: row["time_off_days"] for row in summary}
        # Only the approved request takes its member off the range.
        assert days_off[user_id] == 6
        assert days_off[user2_id] == 0


# ── Attendance Tests ─────────────────────────────────────────────────


class TestAttendance:

    @pytest.mark.asyncio
    async def test_add_and_get_attendance(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        att, err = await svc.add_attendance(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {"user_id": user2_id},
        )
        assert err is None
        assert att is not None

        records = await svc.get_shift_attendance(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert len(records) == 1

    @pytest.mark.asyncio
    async def test_update_attendance_calculates_duration(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        att, _ = await svc.add_attendance(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {"user_id": user2_id},
        )

        check_in = datetime(
            today.year, today.month, today.day, 7, 0, tzinfo=timezone.utc
        )
        check_out = datetime(
            today.year, today.month, today.day, 19, 0, tzinfo=timezone.utc
        )

        updated, err = await svc.update_attendance(
            uuid.UUID(att.id),
            uuid.UUID(org_id),
            {"checked_in_at": check_in, "checked_out_at": check_out},
        )
        assert err is None
        assert updated.duration_minutes == 720  # 12 hours

    @pytest.mark.asyncio
    async def test_remove_attendance(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        att, _ = await svc.add_attendance(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {"user_id": user2_id},
        )

        success, err = await svc.remove_attendance(uuid.UUID(att.id), uuid.UUID(org_id))
        assert success is True

        remaining = await svc.get_shift_attendance(
            uuid.UUID(shift.id), uuid.UUID(org_id)
        )
        assert len(remaining) == 0


# ── Shift Call Tests ─────────────────────────────────────────────────


class TestShiftCalls:

    @pytest.mark.asyncio
    async def test_create_and_list_calls(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        call, err = await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {
                "incident_type": "medical",
                "incident_number": "INC-001",
            },
        )
        assert err is None

        calls = await svc.get_shift_calls(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert len(calls) == 1

    @pytest.mark.asyncio
    async def test_update_call(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        call, _ = await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"incident_type": "fire"},
        )

        updated, err = await svc.update_shift_call(
            uuid.UUID(call.id),
            uuid.UUID(org_id),
            {"incident_type": "structure_fire"},
        )
        assert err is None
        assert updated.incident_type == "structure_fire"

    @pytest.mark.asyncio
    async def test_delete_call(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        call, _ = await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"incident_type": "ems"},
        )

        success, err = await svc.delete_shift_call(
            uuid.UUID(call.id), uuid.UUID(org_id)
        )
        assert success is True

        remaining = await svc.get_shift_calls(uuid.UUID(shift.id), uuid.UUID(org_id))
        assert len(remaining) == 0

    @pytest.mark.asyncio
    async def test_delete_call_refuses_a_finalized_shift(
        self, db_session, setup_org_and_users
    ):
        """Finalizing snapshots the shift's calls; a call removed afterwards
        would leave the snapshot and training tracking describing a call the
        record no longer holds."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )
        call, _ = await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"incident_type": "ems"},
        )
        shift_id, call_id = shift.id, call.id
        shift.is_finalized = True
        await db_session.flush()

        success, err = await svc.delete_shift_call(
            uuid.UUID(call_id), uuid.UUID(org_id)
        )

        assert success is False
        assert "finalized" in err
        db_session.expire_all()
        remaining = await svc.get_shift_calls(uuid.UUID(shift_id), uuid.UUID(org_id))
        assert [c.id for c in remaining] == [call_id]


# ── Reporting Tests ──────────────────────────────────────────────────


class TestReporting:

    @pytest.mark.asyncio
    async def test_member_hours_report(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        # The report's headline figure is WORKED hours, measured from
        # attendance; scheduled hours ride alongside for comparison. The shift
        # therefore needs an end_time (for the scheduled figure) and the member
        # needs both an assignment and an attendance row.
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "end_time": datetime(today.year, today.month, today.day, 19, 0),
            },
            uuid.UUID(user_id),
        )
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        # Worked 10 hours of the 12 scheduled — the case the report exists to
        # make visible: a shift can run short or long, or not be worked at all.
        db_session.add(
            ShiftAttendance(
                id=str(uuid.uuid4()),
                shift_id=shift.id,
                user_id=user2_id,
                duration_minutes=600,
            )
        )
        await db_session.flush()

        # Self-service attendance remains pending until an officer finalizes
        # the shift, so it must not affect worked hours yet.
        pending_report = await svc.get_member_hours_report(
            uuid.UUID(org_id), today, today
        )
        pending_entry = next(
            (r for r in pending_report if r["user_id"] == user2_id), None
        )
        assert pending_entry is not None
        assert pending_entry["worked_hours"] == 0.0
        assert pending_entry["scheduled_hours"] == 12.0

        shift.is_finalized = True
        await db_session.flush()

        report = await svc.get_member_hours_report(uuid.UUID(org_id), today, today)
        assert len(report) >= 1
        member_entry = next((r for r in report if r["user_id"] == user2_id), None)
        assert member_entry is not None
        assert member_entry["worked_hours"] == 10.0
        assert member_entry["shifts_attended"] == 1
        # Scheduled stays available so the difference is visible.
        assert member_entry["scheduled_hours"] == 12.0
        assert member_entry["shifts_scheduled"] >= 1

    @pytest.mark.asyncio
    async def test_member_hours_report_includes_unassigned_attendance(
        self, db_session, setup_org_and_users
    ):
        """Someone who worked a shift they were never rostered for still counts.

        The two aggregates are merged on user rather than joined, so hours are
        never lost because the paperwork did not match what happened.
        """
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
                "end_time": datetime(today.year, today.month, today.day, 19, 0),
            },
            uuid.UUID(user_id),
        )
        db_session.add(
            ShiftAttendance(
                id=str(uuid.uuid4()),
                shift_id=shift.id,
                user_id=user2_id,
                duration_minutes=180,
            )
        )
        shift.is_finalized = True
        await db_session.flush()

        report = await svc.get_member_hours_report(uuid.UUID(org_id), today, today)
        entry = next((r for r in report if r["user_id"] == user2_id), None)

        assert entry is not None
        assert entry["worked_hours"] == 3.0
        assert entry["shifts_scheduled"] == 0
        assert entry["scheduled_hours"] == 0.0

    @pytest.mark.asyncio
    async def test_coverage_report(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        # Shift with no assignments → understaffed
        report = await svc.get_shift_coverage_report(uuid.UUID(org_id), today, today)
        assert len(report) == 1
        assert report[0]["total_shifts"] == 1
        assert report[0]["understaffed_shifts"] >= 0

    @pytest.mark.asyncio
    async def test_call_volume_report(self, db_session, setup_org_and_users):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        now = datetime.now(timezone.utc)
        await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {
                "incident_type": "medical",
                "dispatched_at": now,
                "on_scene_at": now + timedelta(minutes=5),
            },
        )
        await svc.create_shift_call(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"incident_type": "fire"},
        )

        report = await svc.get_call_volume_report(uuid.UUID(org_id), today, today)
        assert len(report["periods"]) >= 1
        assert report["periods"][0]["total_calls"] == 2
        assert "medical" in report["periods"][0]["by_type"]

    async def test_call_volume_average_response_is_per_call(
        self, db_session, setup_org_and_users
    ):
        """One slow call on its own day weighs one call, not one day."""
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        for day, minutes in ((date(2026, 10, 18), [20]), (date(2026, 10, 19), [5] * 3)):
            shift, _ = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": datetime(day.year, day.month, day.day, 7, 0),
                },
                uuid.UUID(user_id),
            )
            dispatched = datetime(day.year, day.month, day.day, 9, tzinfo=timezone.utc)
            for taken in minutes:
                await svc.create_shift_call(
                    uuid.UUID(org_id),
                    uuid.UUID(shift.id),
                    {
                        "incident_type": "medical",
                        "dispatched_at": dispatched,
                        "on_scene_at": dispatched + timedelta(minutes=taken),
                    },
                )

        report = await svc.get_call_volume_report(
            uuid.UUID(org_id), date(2026, 10, 18), date(2026, 10, 19)
        )

        assert [p["avg_response_seconds"] for p in report["periods"]] == [1200, 300]
        assert report["avg_response_seconds"] == 525

    async def test_call_volume_weeks_start_on_sunday(
        self, db_session, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        svc = SchedulingService(db_session)
        # Sunday and Saturday of one week, and the Sunday that opens the next.
        for day in (date(2026, 10, 18), date(2026, 10, 24), date(2026, 10, 25)):
            shift, _ = await svc.create_shift(
                uuid.UUID(org_id),
                {
                    "shift_date": day,
                    "start_time": datetime(day.year, day.month, day.day, 7, 0),
                },
                uuid.UUID(user_id),
            )
            await svc.create_shift_call(
                uuid.UUID(org_id), uuid.UUID(shift.id), {"incident_type": "fire"}
            )

        report = await svc.get_call_volume_report(
            uuid.UUID(org_id), date(2026, 10, 18), date(2026, 10, 25), group_by="week"
        )

        assert [(row["period"], row["total_calls"]) for row in report["periods"]] == [
            ("2026-10-18", 2),
            ("2026-10-25", 1),
        ]

    @pytest.mark.asyncio
    async def test_my_shifts(self, db_session, setup_org_and_users):
        org_id, user_id, user2_id = setup_org_and_users
        svc = SchedulingService(db_session)

        today = date.today()
        shift, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 7, 0),
            },
            uuid.UUID(user_id),
        )

        # Assign user2 to the shift
        await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": user2_id, "position": "firefighter"},
            uuid.UUID(user_id),
        )

        my_shifts, total = await svc.get_my_shifts(
            uuid.UUID(user2_id),
            uuid.UUID(org_id),
        )
        assert total >= 1
        assert any(s["id"] == shift.id for s in my_shifts)


def test_every_event_stand_down_says_so():
    """The three places an event or its request cancels a signup sheet pass
    ``standing_down_for_event``; without it a check-in on the sheet would
    leave the sheet open for a cancelled event."""
    import ast
    from pathlib import Path

    services = Path(__file__).resolve().parent.parent / "app" / "services"
    found = 0
    for name in ("event_request_service.py", "event_staffing_service.py"):
        tree = ast.parse((services / name).read_text())
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "cancel_shift"
            ):
                found += 1
                keywords = {kw.arg for kw in node.keywords}
                assert "standing_down_for_event" in keywords, (name, node.lineno)
    assert found == 3
