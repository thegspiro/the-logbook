"""
Test Module for QR Code Check-In Functionality

This module tests the QR code-based self-check-in system for events,
including time window validation, RSVP creation, and duplicate handling.

To run these tests:
1. Install all dependencies: pip install -r requirements.txt
2. Set up test database configuration
3. Run: pytest tests/test_qr_check_in.py -v

Test Coverage:
- QR code data available within valid time window
- QR code data invalid before/after time window
- QR code respects actual_end_time when set
- Self-check-in creates RSVP for users without existing RSVP
- Duplicate check-in attempts are rejected
- Time window validation for self-check-in
- Cancelled events cannot be checked into
- Cross-organization access is prevented
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.user import User
from app.schemas.event import QRCheckInData
from app.services.event_service import CHECK_OUT_CLOSED, EventService

# ---- Factory helpers to reduce duplication ----


def _make_org(org_id=None, timezone_val=None):
    """Create a mock organization with a timezone attribute."""
    org = MagicMock()
    org.id = org_id or uuid4()
    org.timezone = timezone_val
    return org


def _make_service(mock_db):
    """EventService with the training phase gate stubbed out.

    The gate has its own dedicated suite (test_event_phase_gate.py); left
    live here, its extra queries would desync the positional execute()
    mocks built by _mock_db_returning.
    """
    service = EventService(mock_db)
    service._evaluate_session_phase_warning = AsyncMock(return_value=None)
    return service


def _make_event(org_id=None, **overrides):
    """Create a test Event with sensible defaults."""
    now = datetime.now(timezone.utc)
    defaults = dict(
        id=uuid4(),
        organization_id=org_id or uuid4(),
        title="Test Event",
        description="Test Description",
        event_type=EventType.BUSINESS_MEETING,
        location="Test Location",
        start_datetime=now + timedelta(minutes=30),
        end_datetime=now + timedelta(hours=2),
        requires_rsvp=False,
        is_mandatory=False,
        is_cancelled=False,
        created_by=uuid4(),
    )
    defaults.update(overrides)
    return Event(**defaults)


def _make_user(org_id=None, **overrides):
    """Create a test User with sensible defaults."""
    defaults = dict(
        id=uuid4(),
        organization_id=org_id or uuid4(),
        email="test@example.com",
        first_name="Test",
        last_name="User",
    )
    defaults.update(overrides)
    return User(**defaults)


def _mock_db_returning(*results):
    """Create an AsyncMock db session that returns results in sequence."""
    mock_db = AsyncMock(spec=AsyncSession)
    mocks = []
    for result in results:
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = result
        mocks.append(mock_result)

    call_count = 0

    async def mock_execute(*args, **kwargs):
        nonlocal call_count
        idx = min(call_count, len(mocks) - 1)
        call_count += 1
        return mocks[idx]

    mock_db.execute = mock_execute
    mock_db.add = MagicMock()
    mock_db.commit = AsyncMock()
    mock_db.refresh = AsyncMock()
    return mock_db


class TestQRCheckInTimeValidation:
    """Test time window validation for QR code check-in"""

    @pytest.mark.asyncio
    async def test_qr_data_available_within_time_window(self):
        """Test that QR code data is available when within valid time window"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Test Event",
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
        )
        org = _make_org(org_id=org_id, timezone_val="America/New_York")
        mock_db = _mock_db_returning(event, org)

        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is True
        assert data["event_id"] == str(event.id)
        assert data["event_name"] == "Test Event"
        assert data["timezone"] == "America/New_York"

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("label", "start_offset", "end_offset", "extra_kwargs"),
        [
            ("before window", timedelta(hours=2), timedelta(hours=3), {}),
            ("after scheduled end", timedelta(hours=-3), timedelta(hours=-1), {}),
            (
                "after actual_end_time",
                timedelta(hours=-2),
                timedelta(hours=2),
                {"actual_end_time": "USE_PAST"},
            ),
        ],
        ids=["before_window", "after_scheduled_end", "after_actual_end"],
    )
    async def test_qr_data_not_valid_outside_window(
        self, label, start_offset, end_offset, extra_kwargs
    ):
        """Test that QR code is_valid=False outside the time window"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        if extra_kwargs.get("actual_end_time") == "USE_PAST":
            extra_kwargs["actual_end_time"] = now - timedelta(minutes=30)
        event = _make_event(
            org_id=org_id,
            start_datetime=now + start_offset,
            end_datetime=now + end_offset,
            **extra_kwargs,
        )
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, org)

        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is False

    @pytest.mark.asyncio
    async def test_qr_data_cancelled_event(self):
        """Test that cancelled events return an error (org not queried)"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Cancelled Event",
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
            is_cancelled=True,
            cancellation_reason="Weather conditions",
        )
        mock_db = _mock_db_returning(event)

        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error == "Event has been cancelled"
        assert data is None

    @pytest.mark.asyncio
    async def test_qr_data_event_not_found(self):
        """Test that a missing event returns an error"""
        org_id = uuid4()
        mock_db = _mock_db_returning(None)

        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(uuid4(), org_id)

        assert error is not None
        assert data is None


class TestQRCheckInGuestFlag:
    """The QR page reads whether guests may sign in from this payload.

    The service once left the key out, so the response schema's default
    (False) went to every page: the QR page told managers guest check-in was
    off on an event with it on, and never offered the guest code or its print.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize("allowed", [True, False])
    async def test_reports_the_events_own_guest_setting(self, allowed):
        org_id = uuid4()
        event = _make_event(org_id=org_id, allow_guest_check_in=allowed)
        mock_db = _mock_db_returning(event, _make_org(org_id=org_id))

        data, error = await _make_service(mock_db).get_qr_check_in_data(
            event.id, org_id
        )

        assert error is None
        assert data["allow_guest_check_in"] is allowed
        # What the endpoint actually serializes, not only the service's dict.
        assert QRCheckInData(**data).allow_guest_check_in is allowed

    @pytest.mark.asyncio
    async def test_an_unset_flag_reads_as_off(self):
        org_id = uuid4()
        event = _make_event(org_id=org_id, allow_guest_check_in=None)
        mock_db = _mock_db_returning(event, _make_org(org_id=org_id))

        data, _ = await _make_service(mock_db).get_qr_check_in_data(event.id, org_id)

        assert data["allow_guest_check_in"] is False


class TestQRCheckInRecordsTraining:
    """What the check-in page tells a member about their training record.

    W20-1 found it claiming "Training Record Created" for training events that
    wrote no record. Every Training event's attendance now becomes a training
    record when attendance is finalized, session or not, so ``records_training``
    follows the event type — the same test finalize applies (pitfall #29). The
    session only decides whether an officer approves the credit first, which
    ``training_requires_approval`` reports.
    """

    def _db(self, event, org, session_flag):
        mock_db = _mock_db_returning(event, org)
        base = mock_db.execute
        session_result = MagicMock()
        session_result.scalars.return_value.first.return_value = session_flag
        calls = {"n": 0}

        async def execute(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 3:
                return session_result
            return await base(*args, **kwargs)

        mock_db.execute = execute
        return mock_db, calls

    async def _qr(self, event_type, session_flag):
        org_id = uuid4()
        event = _make_event(org_id=org_id, event_type=event_type)
        db, calls = self._db(event, _make_org(org_id=org_id), session_flag)
        data, error = await _make_service(db).get_qr_check_in_data(event.id, org_id)
        assert error is None
        return data, calls["n"]

    @pytest.mark.asyncio
    async def test_training_event_whose_session_requires_approval(self):
        data, _ = await self._qr(EventType.TRAINING, True)
        assert data["records_training"] is True
        assert data["training_requires_approval"] is True

    @pytest.mark.asyncio
    async def test_training_event_with_no_session_still_records(self):
        """An Events-created Training event has no session and is credited
        all the same, straight to a completed record."""
        data, _ = await self._qr(EventType.TRAINING, None)
        assert data["records_training"] is True
        assert data["training_requires_approval"] is False

    @pytest.mark.asyncio
    async def test_session_without_confirmation_completes_directly(self):
        data, _ = await self._qr(EventType.TRAINING, False)
        assert data["records_training"] is True
        assert data["training_requires_approval"] is False

    @pytest.mark.asyncio
    async def test_other_events_never_record_training_and_do_not_look(self):
        data, queries = await self._qr(EventType.BUSINESS_MEETING, True)
        assert data["records_training"] is False
        assert data["training_requires_approval"] is False
        assert queries == 2


class TestQRCheckInOwnRecord:
    """What the QR data says about the member who scanned.

    The check-in page opens on the check-out screen for a member who is already
    checked in, so it needs their own times. Nothing was returned before, and a
    second scan showed a plain check-in button that only repeated the first
    answer.
    """

    def _db(self, event, org, own):
        mock_db = _mock_db_returning(event, org)
        base = mock_db.execute
        own_result = MagicMock()
        own_result.first.return_value = own
        calls = {"n": 0}

        async def execute(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 3:
                return own_result
            return await base(*args, **kwargs)

        mock_db.execute = execute
        return mock_db, calls

    async def _qr(self, own, user_id=None):
        org_id = uuid4()
        event = _make_event(org_id=org_id)
        db, calls = self._db(event, _make_org(org_id=org_id), own)
        data, error = await _make_service(db).get_qr_check_in_data(
            event.id, org_id, user_id=user_id
        )
        assert error is None
        return data, calls["n"]

    @pytest.mark.asyncio
    async def test_without_a_user_nothing_about_them_is_looked_up(self):
        data, queries = await self._qr(own=None)

        assert queries == 2
        assert data["user_checked_in_at"] is None
        assert data["user_checked_out_at"] is None

    @pytest.mark.asyncio
    async def test_a_member_with_no_record_has_neither_time(self):
        data, _ = await self._qr(own=None, user_id=uuid4())

        assert data["user_checked_in_at"] is None
        assert data["user_checked_out_at"] is None

    @pytest.mark.asyncio
    async def test_an_rsvp_alone_does_not_count_as_checked_in(self):
        own = SimpleNamespace(checked_in=False, checked_in_at=None, checked_out_at=None)

        data, _ = await self._qr(own=own, user_id=uuid4())

        assert data["user_checked_in_at"] is None

    @pytest.mark.asyncio
    async def test_a_checked_in_member_gets_their_check_in_time(self):
        arrived = datetime(2026, 10, 20, 14, 5, tzinfo=timezone.utc)
        own = SimpleNamespace(
            checked_in=True, checked_in_at=arrived, checked_out_at=None
        )

        data, queries = await self._qr(own=own, user_id=uuid4())

        assert queries == 3
        assert data["user_checked_in_at"] == "2026-10-20T14:05:00Z"
        assert data["user_checked_out_at"] is None

    @pytest.mark.asyncio
    async def test_a_member_who_left_gets_both_times(self):
        arrived = datetime(2026, 10, 20, 14, 5, tzinfo=timezone.utc)
        left = datetime(2026, 10, 20, 16, 30, tzinfo=timezone.utc)
        own = SimpleNamespace(
            checked_in=True, checked_in_at=arrived, checked_out_at=left
        )

        data, _ = await self._qr(own=own, user_id=uuid4())

        assert data["user_checked_in_at"] == "2026-10-20T14:05:00Z"
        assert data["user_checked_out_at"] == "2026-10-20T16:30:00Z"


class TestSelfCheckIn:
    """Test self-check-in functionality via QR code"""

    @pytest.mark.asyncio
    async def test_self_check_in_creates_rsvp(self):
        """Test that self-check-in creates RSVP if it doesn't exist"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
        )
        user = _make_user(org_id=org_id)
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org, None)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert error is None
        assert rsvp is not None
        mock_db.add.assert_called_once()
        mock_db.commit.assert_called_once()
        # Verify the RSVP was created with correct check-in data
        added_obj = mock_db.add.call_args[0][0]
        assert added_obj.event_id == event.id
        assert added_obj.user_id == user.id
        assert added_obj.checked_in is True
        assert added_obj.status == RSVPStatus.GOING

    @pytest.mark.asyncio
    async def test_self_check_in_duplicate_check_in(self):
        """Test that duplicate check-in attempts return an error"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
        )
        user = _make_user(org_id=org_id)
        existing_rsvp = EventRSVP(
            id=uuid4(),
            event_id=event.id,
            user_id=user.id,
            status=RSVPStatus.GOING,
            guest_count=0,
            responded_at=now - timedelta(hours=1),
            checked_in=True,
            checked_in_at=now - timedelta(minutes=30),
        )
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org, existing_rsvp)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert error == "ALREADY_CHECKED_IN"
        assert rsvp is not None

    @pytest.mark.asyncio
    async def test_self_check_in_before_window_strict_blocks(self):
        """A STRICT-window event is a hard gate: early check-in is rejected."""
        from app.models.event import CheckInWindowType

        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Future Event",
            start_datetime=now + timedelta(hours=2),
            end_datetime=now + timedelta(hours=3),
            check_in_window_type=CheckInWindowType.STRICT,
        )
        user = _make_user(org_id=org_id)
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert "Check-in is not available yet" in error
        assert rsvp is None
        assert notice is None

    @pytest.mark.asyncio
    async def test_self_check_in_before_window_flexible_allows_with_notice(self):
        """A FLEXIBLE event allows an early check-in but returns a notice
        telling the member when the official window opens."""
        from app.models.event import CheckInWindowType

        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Future Event",
            start_datetime=now + timedelta(minutes=90),
            end_datetime=now + timedelta(hours=3),
            check_in_window_type=CheckInWindowType.FLEXIBLE,
        )
        user = _make_user(org_id=org_id)
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org, None)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert error is None
        assert rsvp is not None
        assert notice is not None
        assert "official check-in window" in notice

    @pytest.mark.asyncio
    async def test_self_check_in_far_before_flexible_window_is_rejected(self):
        """Knowing a future event ID must not permit claiming attendance."""
        from app.models.event import CheckInWindowType

        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Future Event",
            start_datetime=now + timedelta(days=30),
            end_datetime=now + timedelta(days=30, hours=1),
            check_in_window_type=CheckInWindowType.FLEXIBLE,
        )
        user = _make_user(org_id=org_id)
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org)

        rsvp, error, notice = await _make_service(mock_db).self_check_in(
            event.id, user.id, org_id
        )

        assert rsvp is None
        assert "Check-in is not available yet" in error
        assert notice is None
        mock_db.commit.assert_not_awaited()

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("start_offset", "end_offset", "extra_kwargs"),
        [
            (timedelta(hours=-3), timedelta(hours=-1), {}),
            (timedelta(hours=-2), timedelta(hours=2), {"actual_end_time": "USE_PAST"}),
        ],
        ids=["after_scheduled_end", "after_actual_end_time"],
    )
    async def test_self_check_in_after_event_ended(
        self, start_offset, end_offset, extra_kwargs
    ):
        """Test that check-in is rejected when the event has ended"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        if extra_kwargs.get("actual_end_time") == "USE_PAST":
            extra_kwargs["actual_end_time"] = now - timedelta(minutes=30)
        event = _make_event(
            org_id=org_id,
            start_datetime=now + start_offset,
            end_datetime=now + end_offset,
            **extra_kwargs,
        )
        user = _make_user(org_id=org_id)
        org = _make_org(org_id=org_id)
        mock_db = _mock_db_returning(event, user, org)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert "Check-in has closed for this event" in error
        assert "organizer" in error
        assert rsvp is None

    @pytest.mark.asyncio
    async def test_self_check_in_cancelled_event(self):
        """Test that check-in to cancelled event returns an error"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            title="Cancelled Event",
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
            is_cancelled=True,
            cancellation_reason="Weather conditions",
        )
        user = _make_user(org_id=org_id)
        mock_db = _mock_db_returning(event)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, user.id, org_id)

        assert error == "Event has been cancelled"
        assert rsvp is None

    @pytest.mark.asyncio
    async def test_self_check_in_user_not_in_organization(self):
        """Test that users from different organizations cannot check in"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=30),
            end_datetime=now + timedelta(hours=2),
        )
        mock_db = _mock_db_returning(event, None)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(event.id, uuid4(), org_id)

        assert error == "User not found in organization"
        assert rsvp is None

    @pytest.mark.asyncio
    async def test_self_check_in_event_not_found(self):
        """Test that checking in to a nonexistent event returns an error"""
        org_id = uuid4()
        mock_db = _mock_db_returning(None)

        service = _make_service(mock_db)
        rsvp, error, notice = await service.self_check_in(uuid4(), uuid4(), org_id)

        assert error is not None
        assert rsvp is None


class TestCheckInWindowConsistency:
    """Verify that qr-check-in-data and self-check-in use the same time window"""

    @pytest.mark.asyncio
    async def test_qr_data_and_self_check_in_agree_on_window(self):
        """
        Regression: qr-check-in-data previously used a hardcoded 1-hour window
        while self-check-in used the event's check_in_window_type settings.
        Both must now use the same _get_check_in_window logic.
        """
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        # Event starts in 45 minutes — inside the default FLEXIBLE
        # 60-minute window.
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=45),
            end_datetime=now + timedelta(hours=2),
        )
        org = _make_org(org_id=org_id)

        # QR data should report is_valid=True (inside 60-min window)
        mock_db = _mock_db_returning(event, org)
        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is True, (
            "QR data should show check-in as active inside "
            "the event's configured 60-minute check-in window"
        )

    @pytest.mark.asyncio
    async def test_qr_data_valid_within_configured_window(self):
        """Check-in should be valid within the configured minutes_before window"""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        # Event starts in 45 minutes with a 60-minute window
        from app.models.event import CheckInWindowType

        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=45),
            end_datetime=now + timedelta(hours=2),
            check_in_window_type=CheckInWindowType.FLEXIBLE,
            check_in_minutes_before=60,
        )
        org = _make_org(org_id=org_id)

        mock_db = _mock_db_returning(event, org)
        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is True

    @pytest.mark.asyncio
    async def test_qr_data_can_check_in_true_during_flexible_early_grace(self):
        """Regression: the Check In button was gated on `is_valid`, the
        strict on-time window -- so a Flexible event's one-hour early-grace
        admission (`self_check_in` accepts it with a notice) had no button to
        reach it through. `can_check_in` must be True here even though
        `is_valid` (still the strict window, used for the time-range display)
        is False.
        """
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        # Starts in 90 minutes: outside the 60-minute FLEXIBLE window
        # (is_valid False) but inside the additional one-hour early-grace
        # band self_check_in admits (can_check_in True).
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=90),
            end_datetime=now + timedelta(hours=3),
        )
        org = _make_org(org_id=org_id)

        mock_db = _mock_db_returning(event, org)
        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is False
        assert data["can_check_in"] is True
        assert data["has_ended"] is False

    @pytest.mark.asyncio
    async def test_qr_data_says_when_the_event_is_over(self):
        """The check-in page drops Check Out by this flag: a check-out after
        the end is refused, so the button would only return an error."""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now - timedelta(hours=3),
            end_datetime=now - timedelta(minutes=5),
        )

        service = _make_service(_mock_db_returning(event, _make_org(org_id=org_id)))
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["has_ended"] is True

    @pytest.mark.asyncio
    async def test_qr_data_can_check_in_false_far_before_flexible_window(self):
        """A Flexible event more than two hours out is outside even the
        early-grace band -- can_check_in must agree with is_valid there."""
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(days=30),
            end_datetime=now + timedelta(days=30, hours=1),
        )
        org = _make_org(org_id=org_id)

        mock_db = _mock_db_returning(event, org)
        service = _make_service(mock_db)
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is False
        assert data["can_check_in"] is False

    @pytest.mark.asyncio
    async def test_qr_data_gives_a_strict_event_no_early_grace(self):
        """STRICT is a hard gate, and the asymmetry is the point.

        The same twenty minutes that a Flexible event admits with a notice is
        refused outright here, so `can_check_in` must not simply track "within
        an hour of the window" -- it has to read the window type. Without this
        the two branches of `_validate_check_in_window` are covered only in the
        direction that says yes.
        """
        now = datetime.now(timezone.utc)
        org_id = uuid4()
        event = _make_event(
            org_id=org_id,
            start_datetime=now + timedelta(minutes=20),
            end_datetime=now + timedelta(hours=3),
            check_in_window_type="strict",
        )
        org = _make_org(org_id=org_id)

        service = _make_service(_mock_db_returning(event, org))
        data, error = await service.get_qr_check_in_data(event.id, org_id)

        assert error is None
        assert data is not None
        assert data["is_valid"] is False
        assert data["can_check_in"] is False


class TestSelfCheckOutCredit:
    """Leaving is recorded while the event runs, and not after it (EV2-9).

    A member who never tapped out is credited to the event's end when
    attendance is finalized, so a late tap has nothing to add.
    """

    async def _check_out(self, event, checked_in_at):
        org_id = event.organization_id
        user = _make_user(org_id=org_id)
        rsvp = EventRSVP(
            id=uuid4(),
            event_id=event.id,
            user_id=user.id,
            status=RSVPStatus.GOING,
            guest_count=0,
            checked_in=True,
            checked_in_at=checked_in_at,
        )
        mock_db = _mock_db_returning(event, user, _make_org(org_id=org_id), rsvp)
        service = _make_service(mock_db)
        _result, error, _ = await service.self_check_in(
            event.id, user.id, org_id, is_checkout=True
        )
        return rsvp, error

    async def test_a_tap_out_after_the_end_is_refused_while_check_in_is_open(self):
        now = datetime.now(timezone.utc).replace(microsecond=0)
        start = now - timedelta(hours=2)
        event = _make_event(
            start_datetime=start,
            end_datetime=now - timedelta(minutes=10),
            check_in_window_type="window",
            check_in_minutes_after=30,
        )
        rsvp, error = await self._check_out(event, start)
        assert error == CHECK_OUT_CLOSED
        assert rsvp.checked_out_at is None

    async def test_a_tap_out_before_the_end_is_credited_as_tapped(self):
        now = datetime.now(timezone.utc).replace(microsecond=0)
        start = now - timedelta(hours=1)
        event = _make_event(
            start_datetime=start,
            end_datetime=now + timedelta(hours=3),
        )
        rsvp, error = await self._check_out(event, start)
        assert error is None
        assert rsvp.attendance_duration_minutes == 60


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
