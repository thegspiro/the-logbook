from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.models.event import RSVPStatus
from app.schemas.event import RSVPOverride
from app.services.event_service import EventService


@pytest.mark.asyncio
async def test_individual_override_calculates_duration_without_changing_event_times():
    actual_start = datetime(2030, 4, 15, 18, 0, tzinfo=timezone.utc)
    actual_end = datetime(2030, 4, 15, 20, 0, tzinfo=timezone.utc)
    event = SimpleNamespace(actual_start_time=actual_start, actual_end_time=actual_end)
    rsvp = SimpleNamespace(
        status=RSVPStatus.GOING,
        override_check_in_at=None,
        override_check_out_at=None,
        override_duration_minutes=None,
        checked_in=False,
        checked_in_at=None,
    )

    event_result = MagicMock()
    event_result.scalar_one_or_none.return_value = event
    rsvp_result = MagicMock()
    rsvp_result.scalar_one_or_none.return_value = rsvp
    db = AsyncMock()
    db.execute.side_effect = [event_result, rsvp_result]

    check_in = datetime(2030, 4, 15, 18, 10, tzinfo=timezone.utc)
    check_out = datetime(2030, 4, 15, 19, 25, tzinfo=timezone.utc)
    result, error = await EventService(db).override_rsvp_attendance(
        uuid4(),
        uuid4(),
        uuid4(),
        uuid4(),
        RSVPOverride(
            override_check_in_at=check_in,
            override_check_out_at=check_out,
        ),
    )

    assert error is None
    assert result is rsvp
    assert rsvp.override_duration_minutes == 75
    assert event.actual_start_time == actual_start
    assert event.actual_end_time == actual_end
    db.commit.assert_awaited_once()


_IN = datetime(2030, 4, 15, 18, 10, tzinfo=timezone.utc)
_OUT = datetime(2030, 4, 15, 19, 25, tzinfo=timezone.utc)


_START = datetime(2030, 4, 15, 18, 0, tzinfo=timezone.utc)
_END = datetime(2030, 4, 15, 20, 0, tzinfo=timezone.utc)


def _event(end: datetime = _END) -> SimpleNamespace:
    return SimpleNamespace(
        start_datetime=_START,
        end_datetime=end,
        actual_start_time=None,
        actual_end_time=None,
    )


def _credited(event: SimpleNamespace, rsvp: SimpleNamespace) -> int | None:
    return EventService.credited_minutes(event, rsvp, EventService.effective_end(event))


async def _override(
    rsvp: SimpleNamespace,
    data: RSVPOverride,
    event: SimpleNamespace | None = None,
) -> SimpleNamespace:
    event_result = MagicMock()
    event_result.scalar_one_or_none.return_value = event or _event()
    rsvp_result = MagicMock()
    rsvp_result.scalar_one_or_none.return_value = rsvp
    # Read only for a time outside the event's hours, to place it on a day.
    org_result = MagicMock()
    org_result.scalar_one_or_none.return_value = None
    db = AsyncMock()
    db.execute.side_effect = [event_result, rsvp_result, org_result]
    result, error = await EventService(db).override_rsvp_attendance(
        uuid4(), uuid4(), uuid4(), uuid4(), data
    )
    assert error is None
    return result


def _overridden_rsvp(duration: int | None, **times) -> SimpleNamespace:
    return SimpleNamespace(
        status=RSVPStatus.GOING,
        override_check_in_at=times.get("check_in", _IN),
        override_check_out_at=times.get("check_out", _OUT),
        override_duration_minutes=duration,
        checked_in=True,
        checked_in_at=times.get("tap_in", _IN),
        checked_out_at=times.get("tap_out"),
        attendance_duration_minutes=None,
    )


class TestClearingAnOverrideTime:
    """A cleared override time must not leave its derived duration behind.

    Finalize credits ``override_duration_minutes`` ahead of the clock, so a
    stale 75 would keep crediting the old span after the officer emptied the
    check-out box.
    """

    async def test_clearing_check_out_drops_the_duration_it_derived(self):
        rsvp = await _override(
            _overridden_rsvp(75), RSVPOverride(override_check_out_at=None)
        )
        assert rsvp.override_check_out_at is None
        assert rsvp.override_check_in_at == _IN
        assert rsvp.override_duration_minutes is None

    async def test_clearing_check_in_measures_from_the_tap_instead(self):
        # The corrected check-out still stands, so the credit runs from the
        # member's own check-in to it rather than keeping the old span.
        rsvp = await _override(
            _overridden_rsvp(
                75,
                tap_in=datetime(2030, 4, 15, 18, 30, tzinfo=timezone.utc),
                tap_out=datetime(2030, 4, 15, 19, 50, tzinfo=timezone.utc),
            ),
            RSVPOverride(override_check_in_at=None),
        )
        assert rsvp.override_check_in_at is None
        assert rsvp.override_duration_minutes is None
        assert _credited(_event(), rsvp) == 55

    async def test_a_duration_entered_on_purpose_survives_the_clear(self):
        # 30 is not the 75-minute span of the old pair, so it was set
        # deliberately and stands on its own.
        rsvp = await _override(
            _overridden_rsvp(30), RSVPOverride(override_check_out_at=None)
        )
        assert rsvp.override_check_out_at is None
        assert rsvp.override_duration_minutes == 30

    async def test_a_duration_in_the_same_request_is_respected(self):
        rsvp = await _override(
            _overridden_rsvp(75),
            RSVPOverride(override_check_out_at=None, override_duration_minutes=45),
        )
        assert rsvp.override_duration_minutes == 45

    async def test_resending_an_already_empty_time_keeps_the_duration(self):
        # The edit-times form sends null for an empty box on every save; with
        # no previous pair there is nothing the duration was derived from.
        rsvp = await _override(
            _overridden_rsvp(75, check_out=None),
            RSVPOverride(override_check_in_at=_IN, override_check_out_at=None),
        )
        assert rsvp.override_duration_minutes == 75


def _tapped_rsvp(tap_in: datetime, tap_out: datetime | None) -> SimpleNamespace:
    return SimpleNamespace(
        status=RSVPStatus.GOING,
        override_check_in_at=None,
        override_check_out_at=None,
        override_duration_minutes=None,
        checked_in=True,
        checked_in_at=tap_in,
        checked_out_at=tap_out,
        attendance_duration_minutes=None,
    )


def _at(hour: int, minute: int = 0) -> datetime:
    return datetime(2030, 4, 15, hour, minute, tzinfo=timezone.utc)


class TestCorrectingOneTime:
    """Edit Times sends only the time a manager changed.

    A correction to one time stores no minutes. It is credited when read,
    from the corrected time to the member's other credited time, so a later
    change to the event's end still moves it. Finalize skips re-measuring a
    row with any override, so this is the only place it is measured.
    """

    async def test_a_corrected_check_out_alone_sets_the_credit(self):
        rsvp = await _override(
            _tapped_rsvp(_at(18), _at(19, 30)),
            RSVPOverride(override_check_out_at=_at(19)),
        )
        assert rsvp.override_check_in_at is None
        assert rsvp.override_duration_minutes is None
        assert _credited(_event(), rsvp) == 60

    async def test_an_early_tap_still_counts_from_the_scheduled_start(self):
        rsvp = await _override(
            _tapped_rsvp(_at(17, 30), _at(19, 30)),
            RSVPOverride(override_check_out_at=_at(19)),
        )
        assert _credited(_event(), rsvp) == 60

    async def test_a_corrected_check_in_alone_runs_to_the_tapped_check_out(self):
        rsvp = await _override(
            _tapped_rsvp(_at(18, 30), _at(19, 30)),
            RSVPOverride(override_check_in_at=_at(18, 15)),
        )
        assert rsvp.override_check_out_at is None
        assert _credited(_event(), rsvp) == 75

    async def test_a_late_arrival_corrected_alone_earns_nothing_past_the_end(self):
        # Tapped in and out after the 20:00 end: the check-out counts only to
        # the end, which is before even the corrected check-in.
        rsvp = await _override(
            _tapped_rsvp(_at(20, 4), _at(20, 10)),
            RSVPOverride(override_check_in_at=_at(20, 3)),
        )
        assert _credited(_event(), rsvp) == 0

    async def test_a_corrected_check_in_with_no_check_out_runs_to_the_end(self):
        rsvp = await _override(
            _tapped_rsvp(_at(18, 30), None),
            RSVPOverride(override_check_in_at=_at(18, 15)),
        )
        assert _credited(_event(), rsvp) == 105

    async def test_an_extended_end_moves_a_correction_made_before_it(self):
        # 18:00-19:00, tapped out at 19:30: the check-out counts to 19:00.
        # The event is then extended to 19:45 and corrected again; the credit
        # follows the new end rather than a number stored under the old one.
        rsvp = _tapped_rsvp(_at(18), _at(19, 30))
        first = _event(end=_at(19))
        await _override(rsvp, RSVPOverride(override_check_in_at=_at(18, 15)), first)
        assert _credited(first, rsvp) == 45

        extended = _event(end=_at(19, 45))
        await _override(rsvp, RSVPOverride(override_check_in_at=_at(18, 30)), extended)
        assert _credited(extended, rsvp) == 60


class TestApprovedMinutesSurviveACorrection:
    """Minutes an officer approved (here or in a training session's review)
    differ from the span of the times, and stand on their own. Clearing or
    correcting one time does not replace them; setting both times still does,
    as it always has."""

    def _approved(self, minutes: int) -> SimpleNamespace:
        return SimpleNamespace(
            status=RSVPStatus.GOING,
            override_check_in_at=_at(18, 10),
            override_check_out_at=_at(19, 15),
            override_duration_minutes=minutes,
            checked_in=True,
            checked_in_at=_at(18),
            checked_out_at=_at(19, 30),
        )

    async def test_clearing_one_time_keeps_an_approved_zero(self):
        rsvp = await _override(
            self._approved(0), RSVPOverride(override_check_in_at=None)
        )
        assert rsvp.override_check_in_at is None
        assert rsvp.override_duration_minutes == 0

    async def test_correcting_one_time_keeps_approved_minutes(self):
        rsvp = await _override(
            self._approved(30),
            RSVPOverride(override_check_in_at=None, override_check_out_at=_at(19)),
        )
        assert rsvp.override_duration_minutes == 30

    async def test_setting_both_times_replaces_them(self):
        rsvp = await _override(
            self._approved(30),
            RSVPOverride(override_check_in_at=_at(18), override_check_out_at=_at(19)),
        )
        assert rsvp.override_duration_minutes == 60


class TestCheckOutMustFollowTheTappedCheckIn:
    """A corrected check-out is compared with the check-in that will stand
    after the write, not only with a corrected one. A member who tapped in at
    20:10, after a drill's 20:00 end, given a check-out of 20:00 would
    otherwise be stored with a negative span that finalize floors to zero."""

    async def _refused(self, rsvp: SimpleNamespace, data: RSVPOverride) -> str | None:
        event_result = MagicMock()
        event_result.scalar_one_or_none.return_value = _event()
        rsvp_result = MagicMock()
        rsvp_result.scalar_one_or_none.return_value = rsvp
        db = AsyncMock()
        db.execute.side_effect = [event_result, rsvp_result]
        result, error = await EventService(db).override_rsvp_attendance(
            uuid4(), uuid4(), uuid4(), uuid4(), data
        )
        assert result is None
        db.commit.assert_not_awaited()
        return error

    async def test_a_check_out_before_a_tapped_check_in_is_refused(self):
        rsvp = _tapped_rsvp(_at(20, 10), None)
        error = await self._refused(rsvp, RSVPOverride(override_check_out_at=_at(20)))
        assert error == "Check-out must be after check-in"
        assert rsvp.override_check_out_at is None
        assert rsvp.override_duration_minutes is None
        assert not hasattr(rsvp, "overridden_by")

    async def test_a_check_out_equal_to_the_tapped_check_in_is_refused(self):
        rsvp = _tapped_rsvp(_at(19), None)
        error = await self._refused(rsvp, RSVPOverride(override_check_out_at=_at(19)))
        assert error == "Check-out must be after check-in"
        assert rsvp.override_check_out_at is None

    async def test_the_check_in_being_cleared_is_not_the_one_compared(self):
        # Clearing the corrected 18:10 check-in leaves the 19:00 tap standing,
        # so an 18:30 check-out now precedes it.
        rsvp = _overridden_rsvp(None, check_out=None, tap_in=_at(19))
        error = await self._refused(
            rsvp,
            RSVPOverride(override_check_in_at=None, override_check_out_at=_at(18, 30)),
        )
        assert error == "Check-out must be after check-in"
        assert rsvp.override_check_in_at == _IN

    async def test_a_check_out_after_the_tapped_check_in_is_stored(self):
        rsvp = await _override(
            _tapped_rsvp(_at(19), None), RSVPOverride(override_check_out_at=_at(19, 45))
        )
        assert rsvp.override_check_out_at == _at(19, 45)
        assert _credited(_event(), rsvp) == 45

    async def test_correcting_only_the_check_in_of_a_late_pair_still_works(self):
        # Tapped in and out after the end; only the check-in is corrected, so
        # no check-out is sent and there is nothing to compare.
        rsvp = await _override(
            _tapped_rsvp(_at(20, 4), _at(20, 10)),
            RSVPOverride(override_check_in_at=_at(19, 50)),
        )
        assert rsvp.override_check_in_at == _at(19, 50)

    async def test_clearing_the_check_in_beneath_an_earlier_check_out_is_refused(self):
        # The stored 19:25 check-out was measured from the corrected 18:10;
        # with that cleared it would be measured from the 19:40 tap.
        rsvp = _overridden_rsvp(75, tap_in=_at(19, 40))
        error = await self._refused(rsvp, RSVPOverride(override_check_in_at=None))
        assert error == "Check-out must be after check-in"
        assert rsvp.override_check_in_at == _IN
        assert rsvp.override_duration_minutes == 75
