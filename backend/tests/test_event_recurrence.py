"""
Tests for event recurrence date generation
(app/services/event_service.py pure date-math helpers).

Covers _nth_weekday_of_month (1st/3rd/last weekday, non-existent ordinal)
and _generate_recurrence_dates across every pattern (daily, weekly,
biweekly, monthly with end-of-month clamp, monthly-weekday, annually with
the Feb-29 fallback, custom weekdays), duration preservation, and the
exception-date filter. Pure logic; no DB.
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

from app.models.event import RecurrencePattern
from app.services.event_service import EventService

MON, TUE, WED, FRI = 0, 1, 2, 4


def _svc():
    return EventService(MagicMock())


def _gen(start, end, pattern, rec_end, **kw):
    return _svc()._generate_recurrence_dates(start, end, pattern, rec_end, **kw)


class TestNthWeekdayOfMonth:
    REF = datetime(2026, 1, 1, 19, 0)

    def test_first_monday(self):
        # First Monday of June 2026 is the 1st.
        out = EventService._nth_weekday_of_month(2026, 6, MON, 1, self.REF)
        assert out.date() == datetime(2026, 6, 1).date()
        assert out.hour == 19  # time copied from reference

    def test_third_tuesday(self):
        # Third Tuesday of June 2026 is the 16th.
        out = EventService._nth_weekday_of_month(2026, 6, TUE, 3, self.REF)
        assert out.date() == datetime(2026, 6, 16).date()

    def test_last_friday(self):
        # Last Friday of June 2026 is the 26th.
        out = EventService._nth_weekday_of_month(2026, 6, FRI, -1, self.REF)
        assert out.date() == datetime(2026, 6, 26).date()

    def test_nonexistent_fifth_monday_returns_none(self):
        # February 2026 (28 days) has exactly four Mondays.
        assert EventService._nth_weekday_of_month(2026, 2, MON, 5, self.REF) is None


class TestTheStartIsNoEarlierThan:
    """EV2-74: a pattern that names weekdays begins on the first date that
    fits it, not on whatever day the form's start held."""

    def test_monthly_weekday_waits_for_the_first_fitting_date(self):
        # Wednesday 16 December: the next 2nd Tuesday is 12 January.
        start = datetime(2026, 12, 16, 19, 0)
        out = _gen(
            start,
            start,
            "monthly_weekday",
            datetime(2027, 2, 28),
            weekday=TUE,
            week_ordinal=2,
        )
        assert [s for s, _ in out] == [
            datetime(2027, 1, 12, 19, 0),
            datetime(2027, 2, 9, 19, 0),
        ]

    def test_a_start_that_fits_is_the_first_date(self):
        start = datetime(2026, 12, 8, 19, 0)
        out = _gen(
            start,
            start,
            "monthly_weekday",
            datetime(2027, 1, 31),
            weekday=TUE,
            week_ordinal=2,
        )
        assert [s.date().isoformat() for s, _ in out] == ["2026-12-08", "2027-01-12"]

    def test_custom_days_skip_a_start_on_another_day(self):
        start = datetime(2026, 12, 15, 19, 0)  # a Tuesday
        out = _gen(start, start, "custom", datetime(2026, 12, 22), custom_days=[0, 2])
        assert [s.day for s, _ in out] == [16, 21]

    def test_a_yearly_weekday_later_this_year_is_not_skipped(self):
        # 4th Monday of July, entered in January 2027: July 2027 comes first.
        start = datetime(2027, 1, 5, 19, 0)
        out = _gen(
            start,
            start,
            "annually_weekday",
            datetime(2028, 12, 31),
            weekday=MON,
            week_ordinal=4,
            month=7,
        )
        assert [s.date().isoformat() for s, _ in out] == ["2027-07-26", "2028-07-24"]

    def test_no_fitting_date_before_the_end_makes_no_events(self):
        start = datetime(2026, 12, 16, 19, 0)
        assert (
            _gen(
                start,
                start,
                "monthly_weekday",
                datetime(2026, 12, 31),
                weekday=TUE,
                week_ordinal=2,
            )
            == []
        )

    def test_an_extension_steps_from_the_occurrence_it_is_given(self):
        # December's meeting was moved a day early; December is still done.
        start = datetime(2026, 12, 7, 19, 0)
        out = _gen(
            start,
            start,
            "monthly_weekday",
            datetime(2027, 1, 31),
            weekday=TUE,
            week_ordinal=2,
            align_start=False,
        )
        assert [s.date().isoformat() for s, _ in out] == ["2026-12-07", "2027-01-12"]


class TestRecurrenceCadences:
    def test_daily(self):
        start = datetime(2026, 6, 1, 9, 0)
        end = datetime(2026, 6, 1, 10, 0)
        out = _gen(start, end, "daily", datetime(2026, 6, 4, 9, 0))
        assert [s.date().day for s, _ in out] == [1, 2, 3, 4]

    def test_weekly(self):
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(start, start, "weekly", datetime(2026, 6, 29, 9, 0))
        assert [s.date().day for s, _ in out] == [1, 8, 15, 22, 29]

    def test_biweekly(self):
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(start, start, "biweekly", datetime(2026, 7, 1, 9, 0))
        assert [s.date() for s, _ in out] == [
            datetime(2026, 6, 1).date(),
            datetime(2026, 6, 15).date(),
            datetime(2026, 6, 29).date(),
        ]

    def test_monthly_anchors_to_original_day(self):
        # A 31st-of-month series clamps only for short months and returns to the
        # 31st afterward — it must NOT drift down to the 28th permanently once
        # February clamps it (the previous behaviour, now fixed).
        start = datetime(2026, 1, 31, 9, 0)
        out = _gen(start, start, "monthly", datetime(2026, 5, 31, 9, 0))
        assert [s.date() for s, _ in out] == [
            datetime(2026, 1, 31).date(),
            datetime(2026, 2, 28).date(),
            datetime(2026, 3, 31).date(),  # back to 31, not stuck at 28
            datetime(2026, 4, 30).date(),
            datetime(2026, 5, 31).date(),
        ]

    def test_monthly_weekday(self):
        # 1st Monday of each month starting June 1 (a Monday).
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(
            start,
            start,
            "monthly_weekday",
            datetime(2026, 8, 31, 9, 0),
            weekday=MON,
            week_ordinal=1,
        )
        assert [s.date() for s, _ in out] == [
            datetime(2026, 6, 1).date(),
            datetime(2026, 7, 6).date(),
            datetime(2026, 8, 3).date(),
        ]

    def test_annually_leap_day_returns_to_29(self):
        # A Feb 29 series falls back to Feb 28 in non-leap years but returns to
        # Feb 29 the next leap year, rather than being pinned to 28 forever.
        start = datetime(2024, 2, 29, 9, 0)  # leap day
        out = _gen(start, start, "annually", datetime(2028, 3, 1, 9, 0))
        assert [s.date() for s, _ in out] == [
            datetime(2024, 2, 29).date(),
            datetime(2025, 2, 28).date(),
            datetime(2026, 2, 28).date(),
            datetime(2027, 2, 28).date(),
            datetime(2028, 2, 29).date(),  # leap year again -> back to 29
        ]

    def test_custom_weekdays(self):
        # Mondays and Wednesdays, starting Monday June 1.
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(
            start,
            start,
            "custom",
            datetime(2026, 6, 10, 9, 0),
            custom_days=[MON, WED],
        )
        assert [s.date().day for s, _ in out] == [1, 3, 8, 10]


class TestDurationAndExceptions:
    def test_duration_preserved(self):
        start = datetime(2026, 6, 1, 9, 0)
        end = datetime(2026, 6, 1, 11, 30)
        out = _gen(start, end, "daily", datetime(2026, 6, 3, 9, 0))
        for s, e in out:
            assert e - s == timedelta(hours=2, minutes=30)

    def test_exception_dates_filtered(self):
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(
            start,
            start,
            "daily",
            datetime(2026, 6, 4, 9, 0),
            exceptions=["2026-06-02", "2026-06-03"],
        )
        assert [s.date().day for s, _ in out] == [1, 4]

    def test_unknown_pattern_yields_single_occurrence(self):
        start = datetime(2026, 6, 1, 9, 0)
        out = _gen(start, start, "not_a_pattern", datetime(2026, 6, 30, 9, 0))
        assert len(out) == 1


class TestDepartmentWallClock:
    """W18-1: a series is stepped in the department's wall-clock time.

    Stepping the stored UTC instant moved a weekly 7pm drill to 6pm when
    daylight saving ended, and — a US evening being tomorrow in UTC — matched
    weekdays and skipped dates against the wrong day.
    """

    CHI = ZoneInfo("America/Chicago")

    def _local(self, dt):
        return dt.astimezone(self.CHI)

    def test_weekly_7pm_stays_7pm_across_the_end_of_daylight_saving(self):
        # 7-9pm Chicago, Mondays 5 Oct - 16 Nov 2026; DST ends Sun 1 Nov.
        start = datetime(2026, 10, 6, 0, 0, tzinfo=timezone.utc)
        out = _gen(
            start,
            start + timedelta(hours=2),
            "weekly",
            datetime(2026, 11, 17, 5, 59, tzinfo=timezone.utc),
            timezone_=self.CHI,
        )
        locals_ = [self._local(s) for s, _ in out]
        assert len(out) == 7
        assert {(d.weekday(), d.hour, d.minute) for d in locals_} == {(MON, 19, 0)}
        assert out[4][0] == datetime(2026, 11, 3, 1, 0, tzinfo=timezone.utc)
        assert all(e - s == timedelta(hours=2) for s, e in out)

    def test_a_skipped_date_is_the_departments_date(self):
        start = datetime(2026, 10, 6, 0, 0, tzinfo=timezone.utc)  # Mon 5 Oct, 7pm
        out = _gen(
            start,
            start + timedelta(hours=2),
            "weekly",
            datetime(2026, 10, 27, 4, 59, tzinfo=timezone.utc),
            exceptions=["2026-10-12"],
            timezone_=self.CHI,
        )
        assert [self._local(s).day for s, _ in out] == [5, 19, 26]

    def test_custom_weekdays_are_the_departments_weekdays(self):
        # Mon and Wed at 7pm Chicago: Tue and Thu in UTC.
        start = datetime(2026, 10, 6, 0, 0, tzinfo=timezone.utc)
        out = _gen(
            start,
            start + timedelta(hours=1),
            RecurrencePattern.CUSTOM.value,
            datetime(2026, 10, 13, 4, 59, tzinfo=timezone.utc),
            custom_days=[MON, WED],
            timezone_=self.CHI,
        )
        assert [self._local(s).strftime("%a %H") for s, _ in out] == [
            "Mon 19",
            "Wed 19",
            "Mon 19",
        ]

    def test_naive_utc_in_gives_naive_utc_out(self):
        # The rolling-extension task passes naive-but-UTC column values.
        start = datetime(2026, 10, 27, 0, 0)
        out = _gen(
            start,
            start + timedelta(hours=2),
            "weekly",
            datetime(2026, 11, 4, 0, 0),
            timezone_=self.CHI,
        )
        assert out == [
            (datetime(2026, 10, 27, 0, 0), datetime(2026, 10, 27, 2, 0)),
            (datetime(2026, 11, 3, 1, 0), datetime(2026, 11, 3, 3, 0)),
        ]

    async def test_create_steps_the_series_in_the_departments_zone(self):
        svc = EventService(MagicMock())
        event_data = {
            "recurrence_pattern": "weekly",
            "recurrence_end_date": datetime(2026, 11, 17, 5, 59, tzinfo=timezone.utc),
            "start_datetime": datetime(2026, 10, 6, 0, 0, tzinfo=timezone.utc),
            "end_datetime": datetime(2026, 10, 6, 2, 0, tzinfo=timezone.utc),
            "title": "Weekly Drill",
        }
        with patch(
            "app.services.event_service.resolve_scheduling_timezone",
            AsyncMock(return_value=self.CHI),
        ), patch.object(svc, "_generate_recurrence_dates", return_value=[]) as generate:
            await svc.create_recurring_event(
                event_data, organization_id="org-1", created_by="u1"
            )
        assert generate.call_args.kwargs["timezone_"] == self.CHI


class TestCreateRecurringEventLocationValidation:
    """EV-8 (pass 2): create_recurring_event must validate a client-supplied
    location_id in-org before storing it on every occurrence — otherwise a
    foreign location_id is persisted and its name leaks back through the
    eager-loaded relationship in the 201 response (the same guard create_event
    already has)."""

    async def test_foreign_location_rejected(self):
        svc = EventService(MagicMock())
        event_data = {
            "recurrence_pattern": "weekly",
            "start_datetime": datetime(2026, 6, 1, 19, 0),
            "end_datetime": datetime(2026, 6, 1, 21, 0),
            "location_id": "loc-from-another-org",
            "title": "Weekly Drill",
        }
        with patch("app.services.event_service.LocationService") as location_service:
            location_service.return_value.get_location = AsyncMock(return_value=None)
            events, error = await svc.create_recurring_event(
                event_data, organization_id="org-1", created_by="u1"
            )
        assert events == []
        assert error == "Location not found"


class TestCreateRecurringEventTemplateValidation:
    """Same XC-1 shape as location_id above: a client-supplied template_id
    must belong to the caller's org before it's stored on every occurrence."""

    async def test_foreign_template_rejected(self):
        svc = EventService(MagicMock())
        event_data = {
            "recurrence_pattern": "weekly",
            "start_datetime": datetime(2026, 6, 1, 19, 0),
            "end_datetime": datetime(2026, 6, 1, 21, 0),
            "template_id": "template-from-another-org",
            "title": "Weekly Drill",
        }
        with patch.object(
            svc, "get_template", new_callable=AsyncMock, return_value=None
        ):
            events, error = await svc.create_recurring_event(
                event_data, organization_id="org-1", created_by="u1"
            )
        assert events == []
        assert error == "Template not found"


class TestCreateRecurringEventAttendeeVisibility:
    """RecurringEventCreate was the one event-create schema missing
    attendee_visibility — EventCreate/EventUpdate/EventTemplateCreate/
    EventTemplateUpdate all declare it. Pydantic silently drops unknown
    fields by default, so an organizer's explicit choice for a series was
    dropped before create_recurring_event ever saw it, and every occurrence
    stored NULL (inheriting the org default) instead."""

    def test_field_is_accepted_and_dumped(self):
        from app.schemas.event import RecurringEventCreate

        data = RecurringEventCreate(
            title="Weekly Drill",
            start_datetime=datetime(2026, 6, 1, 19, 0),
            end_datetime=datetime(2026, 6, 1, 21, 0),
            recurrence_pattern="weekly",
            recurrence_end_date=datetime(2026, 8, 1, 19, 0),
            attendee_visibility="managers",
        )
        # create_recurring_event spreads **event_data straight onto every
        # Event(...) it constructs, so surviving the dump is what actually
        # gets it stored — not merely accepted by the schema.
        assert data.model_dump()["attendee_visibility"] == "managers"

    def test_invalid_value_rejected(self):
        import pytest
        from pydantic import ValidationError

        from app.schemas.event import RecurringEventCreate

        with pytest.raises(ValidationError):
            RecurringEventCreate(
                title="Weekly Drill",
                start_datetime=datetime(2026, 6, 1, 19, 0),
                end_datetime=datetime(2026, 6, 1, 21, 0),
                recurrence_pattern="weekly",
                attendee_visibility="everyone",
            )


def test_all_patterns_have_a_test():
    # Guard: every RecurrencePattern value is exercised above (custom/weekday
    # variants included), so a new pattern won't silently go untested.
    covered = {
        "daily",
        "weekly",
        "biweekly",
        "monthly",
        "monthly_weekday",
        "annually",
        "custom",
    }
    known = {p.value for p in RecurrencePattern}
    # annually_weekday is the only one not directly exercised here.
    assert known - covered == {"annually_weekday"}


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
