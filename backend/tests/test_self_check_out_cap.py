"""A member's late check-out counts to one hour past the shift's end.

Owner decision 2026-12-15 (SCH2-5). A member who forgot to check out was
credited every hour until they did: five days after a 12-hour shift recorded
120 hours, and every hours total read it until an officer finalized the shift.

No database: the rule is a pure function, and the service test stubs the two
locking reads ``member_check_out`` makes.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.scheduling_service import (
    SELF_CHECK_OUT_GRACE,
    SchedulingService,
    self_check_out_time,
)

pytestmark = pytest.mark.unit

START = datetime(2026, 6, 1, 11, 0, tzinfo=timezone.utc)
END = START + timedelta(hours=12)


class TestSelfCheckOutTime:
    def test_before_the_end_is_recorded_as_tapped(self):
        now = END - timedelta(hours=2)

        assert self_check_out_time(START, END, now) == (now, False)

    def test_within_the_hour_after_the_end_is_recorded_as_tapped(self):
        now = END + SELF_CHECK_OUT_GRACE

        assert self_check_out_time(START, END, now) == (now, False)

    def test_a_minute_past_the_hour_is_capped(self):
        now = END + SELF_CHECK_OUT_GRACE + timedelta(minutes=1)

        assert self_check_out_time(START, END, now) == (
            END + timedelta(hours=1),
            True,
        )

    def test_five_days_late_counts_thirteen_hours_not_one_hundred_and_twenty(self):
        recorded, capped = self_check_out_time(START, END, END + timedelta(days=5))

        assert capped is True
        assert (recorded - START) == timedelta(hours=13)

    def test_a_shift_with_no_end_is_not_capped(self):
        now = START + timedelta(days=5)

        assert self_check_out_time(START, None, now) == (now, False)

    def test_a_check_in_after_the_cap_is_credited_nothing(self):
        checked_in = END + timedelta(hours=3)

        recorded, capped = self_check_out_time(
            checked_in, END, END + timedelta(hours=4)
        )

        assert capped is True
        assert recorded == checked_in

    def test_stored_naive_times_are_read_as_utc(self):
        # MySQL hands DATETIME back with no offset.
        recorded, capped = self_check_out_time(
            START.replace(tzinfo=None),
            END.replace(tzinfo=None),
            END + timedelta(days=1),
        )

        assert capped is True
        assert recorded == END + timedelta(hours=1)


def _service(shift, attendance) -> SchedulingService:
    db = MagicMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = attendance
    db.execute = AsyncMock(return_value=result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = SchedulingService(db)
    service.get_shift_by_id = AsyncMock(return_value=shift)
    service._sync_outreach_credit = AsyncMock()
    return service


class TestMemberCheckOut:
    async def test_a_late_check_out_stores_the_capped_time_and_says_so(self):
        now = datetime.now(timezone.utc)
        shift = SimpleNamespace(is_finalized=False, end_time=now - timedelta(days=5))
        attendance = SimpleNamespace(
            checked_in_at=shift.end_time - timedelta(hours=12),
            checked_out_at=None,
            duration_minutes=None,
        )

        result, error = await _service(shift, attendance).member_check_out(
            "shift-1", "user-1", "org-1"
        )

        assert error is None
        assert result.checked_out_at == shift.end_time + timedelta(hours=1)
        assert result.duration_minutes == 13 * 60
        assert result.check_out_capped is True

    async def test_a_check_out_during_the_shift_is_untouched(self):
        now = datetime.now(timezone.utc)
        shift = SimpleNamespace(is_finalized=False, end_time=now + timedelta(hours=4))
        attendance = SimpleNamespace(
            checked_in_at=now - timedelta(hours=8, seconds=30),
            checked_out_at=None,
            duration_minutes=None,
        )

        result, error = await _service(shift, attendance).member_check_out(
            "shift-1", "user-1", "org-1"
        )

        assert error is None
        assert result.duration_minutes == 8 * 60
        assert result.check_out_capped is False


class TestStoredShiftTotalReportsLikeItsMinutes:
    """The shift's stored total is shown to the quarter hour, as its
    attendance rows are, so the snapshot must not move the figure first."""

    @pytest.mark.parametrize("minutes", range(1, 24 * 60))
    def test_a_total_kept_to_the_hundredth_reports_the_same_quarter(self, minutes):
        from app.utils.hours import hours_from_minutes, round_hours_to_quarter

        stored = round(minutes / 60.0, 2)

        assert round_hours_to_quarter(stored) == hours_from_minutes(minutes)


class TestCardCheckOutSaysSo:
    """The card station prints the service's message and nothing else, so a
    capped check-out has to say it was capped there."""

    async def _tap(self, capped):
        from unittest.mock import AsyncMock, MagicMock, patch

        from app.services import nfc_tag_service
        from app.services.nfc_tag_service import NfcCheckInDirection, NfcTagService

        attendance = SimpleNamespace(
            checked_in_at=datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc),
            checked_out_at=None,
        )
        record = SimpleNamespace(
            checked_out_at=datetime(2026, 6, 2, 1, 0, tzinfo=timezone.utc),
            duration_minutes=780,
            check_out_capped=capped,
        )
        scheduling = MagicMock()
        scheduling.get_shift_by_id = AsyncMock(return_value=SimpleNamespace(id="s1"))
        scheduling.get_my_attendance = AsyncMock(return_value=attendance)
        scheduling.member_check_out = AsyncMock(return_value=(record, None))
        service = NfcTagService(MagicMock())
        service._shift_label = AsyncMock(return_value="Engine 1 day shift")
        with patch.object(
            nfc_tag_service, "SchedulingService", return_value=scheduling
        ):
            return await service._check_in_shift(
                "org-1", SimpleNamespace(id="u1"), "s1", NfcCheckInDirection.OUT
            )

    async def test_a_capped_check_out_tells_the_member(self):
        result = await self._tap(capped=True)
        assert "one hour after the shift ended" in result["message"]
        assert "officer can correct it" in result["message"]

    async def test_an_ordinary_check_out_reads_as_before(self):
        result = await self._tap(capped=False)
        assert result["message"] == "Checked out of Engine 1 day shift."
