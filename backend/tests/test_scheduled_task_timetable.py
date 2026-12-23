"""The built-in scheduler runs daily, weekly and monthly tasks at their set time.

It used to repeat each one every 24 hours (7 days, 30 days) counted from the
moment the backend started, so a restart at 15:00 moved every 06:20 job to
15:00 for good. A screening booked for tomorrow after that 15:00 run then had
no day-before reminder, and its day-of reminder fell after the appointment.

Owner decisions of 2026-12-09, each asserted below:

- the set time is the one in ``SCHEDULE[task]["cron"]``, read on the
  department's timezone;
- at startup, a task whose set time has already passed today runs (it may have
  been missed while the backend was down); one whose time is still to come
  waits for it;
- weekly and monthly tasks keep to their set day as well.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from app.services.scheduled_task_timetable import (
    SetTime,
    build_timetable,
    department_timezone,
    latest_slot,
    parse_set_time,
    rebase_timetable,
)

NY = ZoneInfo("America/New_York")
LA = ZoneInfo("America/Los_Angeles")

# 2026-12-07 is a Monday.
MONDAY = (2026, 12, 7)


def _at(hour: int, minute: int = 0, *, day=MONDAY, tz=NY) -> datetime:
    return datetime(*day, hour, minute, tzinfo=tz)


DAILY_0620 = {"cron": "20 6 * * *"}
MONDAY_0700 = {"cron": "0 7 * * 1"}
FIRST_0800 = {"cron": "0 8 1 * *"}


def _only(entries, name):
    return next(e for e in entries if e.name == name)


def _timetable(boot: datetime, **tasks):
    """Build a timetable of ``name=(interval, schedule entry)`` booted at
    ``boot``."""
    intervals = {name: interval for name, (interval, _) in tasks.items()}
    schedule = {name: entry for name, (_, entry) in tasks.items() if entry}
    return build_timetable(intervals, schedule, boot)


@pytest.mark.unit
class TestParseSetTime:
    def test_daily(self):
        assert parse_set_time("20 6 * * *") == SetTime(6, 20)

    def test_weekly(self):
        assert parse_set_time("0 7 * * 1") == SetTime(7, 0, weekday=0)

    def test_sunday_is_both_zero_and_seven(self):
        assert parse_set_time("0 2 * * 0") == SetTime(2, 0, weekday=6)
        assert parse_set_time("0 2 * * 7") == SetTime(2, 0, weekday=6)

    def test_monthly(self):
        assert parse_set_time("0 8 1 * *") == SetTime(8, 0, day_of_month=1)

    @pytest.mark.parametrize(
        "cron",
        [
            "*/15 * * * *",
            "0 */6 * * *",
            "0 6-8 * * *",
            "0 6 * * 1-5",
            "0 6 1 * 1",
            "0 6 * 2 *",
            "60 6 * * *",
            "0 24 * * *",
            "0 6 32 * *",
            "0 6 * *",
            "",
        ],
    )
    def test_anything_but_one_time_a_day_week_or_month_is_refused(self, cron):
        with pytest.raises(
            ValueError, match="five cron fields|must be a number|set month|together"
        ):
            parse_set_time(cron)


@pytest.mark.unit
class TestLatestSlot:
    def test_before_the_time_it_is_yesterday(self):
        assert latest_slot(SetTime(6, 20), _at(6, 19)) == _at(6, 20, day=(2026, 12, 6))

    def test_at_the_time_it_is_today(self):
        assert latest_slot(SetTime(6, 20), _at(6, 20)) == _at(6, 20)

    def test_weekly_falls_back_to_last_week_on_any_other_day(self):
        tuesday = _at(9, day=(2026, 12, 8))
        assert latest_slot(SetTime(7, 0, weekday=0), tuesday) == _at(7)
        assert latest_slot(SetTime(7, 0, weekday=0), _at(6, 59)) == _at(
            7, day=(2026, 11, 30)
        )

    def test_monthly_skips_months_without_the_day(self):
        march_1 = datetime(2027, 3, 1, 12, tzinfo=NY)
        assert latest_slot(SetTime(8, 0, day_of_month=31), march_1) == datetime(
            2027, 1, 31, 8, tzinfo=NY
        )

    def test_it_crosses_a_year_end(self):
        slot = latest_slot(SetTime(6, 20), datetime(2027, 1, 1, 5, tzinfo=NY))
        assert slot == datetime(2026, 12, 31, 6, 20, tzinfo=NY)

    def test_a_time_inside_the_spring_gap_still_falls_on_its_day(self):
        """02:30 does not exist in New York on 2026-03-08; the slot is still
        that day's, not the day before's."""
        slot = latest_slot(SetTime(2, 30), datetime(2026, 3, 8, 4, tzinfo=NY))
        assert slot.date() == datetime(2026, 3, 8).date()


@pytest.mark.unit
class TestOnStartup:
    def test_a_time_still_to_come_today_waits(self):
        """A 03:00 restart sends no 06:20 reminders at 03:00."""
        entry = _only(_timetable(_at(3), reminders=(86400, DAILY_0620)), "reminders")
        assert not entry.is_due(0.0, _at(3))
        assert not entry.is_due(0.0, _at(6, 19))
        assert entry.is_due(0.0, _at(6, 20))

    def test_a_time_already_passed_today_catches_up(self):
        entry = _only(_timetable(_at(15), reminders=(86400, DAILY_0620)), "reminders")
        assert entry.is_due(0.0, _at(15))

    def test_a_weekly_task_catches_up_later_on_its_day(self):
        entry = _only(_timetable(_at(9), weekly=(604800, MONDAY_0700)), "weekly")
        assert entry.is_due(0.0, _at(9))

    def test_a_weekly_task_waits_for_its_day_after_it(self):
        tuesday = _at(9, day=(2026, 12, 8))
        entry = _only(_timetable(tuesday, weekly=(604800, MONDAY_0700)), "weekly")
        assert not entry.is_due(0.0, tuesday)
        assert not entry.is_due(0.0, _at(6, 59, day=(2026, 12, 14)))
        assert entry.is_due(0.0, _at(7, day=(2026, 12, 14)))

    def test_a_monthly_task_waits_for_the_first(self):
        boot = _at(9, day=(2026, 12, 2))
        entry = _only(_timetable(boot, monthly=(2592000, FIRST_0800)), "monthly")
        assert not entry.is_due(0.0, boot)
        assert entry.is_due(0.0, datetime(2027, 1, 1, 8, tzinfo=NY))

    def test_an_interval_task_still_runs_at_startup(self):
        entry = _only(_timetable(_at(3), every_15=(900, None)), "every_15")
        assert entry.is_due(1000.0, _at(3))


@pytest.mark.unit
class TestOncePerSlot:
    def test_after_running_it_waits_for_tomorrow(self):
        entry = _only(_timetable(_at(3), reminders=(86400, DAILY_0620)), "reminders")
        entry.mark_run(0.0, _at(6, 20))

        assert not entry.is_due(0.0, _at(6, 21))
        assert not entry.is_due(0.0, _at(23, 59))
        tomorrow = (2026, 12, 8)
        assert not entry.is_due(0.0, _at(6, 19, day=tomorrow))
        assert entry.is_due(0.0, _at(6, 20, day=tomorrow))

    def test_the_repeated_hour_in_autumn_runs_it_once(self):
        """01:15 happens twice in New York on 2026-11-01."""
        start = datetime(2026, 11, 1, 0, 30, tzinfo=NY)
        entry = _only(_timetable(start, night=(86400, {"cron": "15 1 * * *"})), "night")
        first = datetime(2026, 11, 1, 1, 15, tzinfo=NY)
        assert entry.is_due(0.0, first)
        entry.mark_run(0.0, first)

        second = datetime(2026, 11, 1, 1, 30, fold=1, tzinfo=NY)
        assert second > first
        assert not entry.is_due(0.0, second)

    def test_moving_the_department_west_does_not_run_it_twice(self):
        """Ran at 06:20 New York; the department then changes to Los Angeles,
        where 06:20 is still three hours away. That day's run is done; the next
        is the following day's 06:20 on the new clock."""
        entry = _only(_timetable(_at(3), reminders=(86400, DAILY_0620)), "reminders")
        entry.mark_run(0.0, _at(6, 20))

        assert not entry.is_due(0.0, _at(7).astimezone(LA))
        assert not entry.is_due(0.0, _at(6, 20, tz=LA))
        assert entry.is_due(0.0, _at(6, 20, day=(2026, 12, 8), tz=LA))

    def test_moving_west_before_today_s_time_waits_for_it(self):
        """Ran Tuesday 06:20 New York; on Wednesday at 04:00 the department
        moves to Chicago, where Tuesday's 06:20 is an hour later in UTC than
        the slot that ran. That is still Tuesday's slot, not a new one."""
        chicago = ZoneInfo("America/Chicago")
        tuesday, wednesday = (2026, 12, 8), (2026, 12, 9)
        entry = _only(
            _timetable(_at(3, day=tuesday), reminders=(86400, DAILY_0620)),
            "reminders",
        )
        entry.mark_run(0.0, _at(6, 20, day=tuesday))

        assert not entry.is_due(0.0, _at(4, day=wednesday, tz=chicago))
        assert entry.is_due(0.0, _at(6, 20, day=wednesday, tz=chicago))

    def test_moving_east_after_today_s_run_does_not_repeat_it(self):
        entry = _only(
            _timetable(_at(3, tz=LA), reminders=(86400, DAILY_0620)), "reminders"
        )
        entry.mark_run(0.0, _at(6, 20, tz=LA))
        assert not entry.is_due(0.0, _at(13))

    def test_an_interval_task_waits_out_its_interval(self):
        entry = _only(_timetable(_at(3), every_15=(900, None)), "every_15")
        entry.mark_run(100.0, _at(3))
        assert not entry.is_due(999.0, _at(3, 15))
        assert entry.is_due(1000.0, _at(3, 15))


@pytest.mark.unit
class TestTakingOverTheClaim:
    """A standby worker builds its timetable at startup, then waits for the
    claim. When it takes over days later, slots that passed while another
    worker held the claim are not owed to it: it applies the startup rule
    afresh, as of the takeover."""

    def _standby(self):
        return _timetable(
            _at(3, day=(2026, 11, 30)),
            reminders=(86400, DAILY_0620),
            archival=(604800, {"cron": "0 2 * * 0"}),
            every_15=(900, None),
        )

    def test_before_today_s_time_nothing_past_runs(self):
        entries = self._standby()
        takeover = _at(3, day=(2026, 12, 9))
        rebase_timetable(entries, takeover)

        assert not _only(entries, "reminders").is_due(0.0, takeover)
        assert not _only(entries, "archival").is_due(0.0, takeover)
        assert _only(entries, "reminders").is_due(0.0, _at(6, 20, day=(2026, 12, 9)))
        assert _only(entries, "archival").is_due(0.0, _at(2, day=(2026, 12, 13)))

    def test_after_today_s_time_it_catches_up_as_at_startup(self):
        entries = self._standby()
        takeover = _at(15, day=(2026, 12, 9))
        rebase_timetable(entries, takeover)
        assert _only(entries, "reminders").is_due(0.0, takeover)

    def test_a_run_of_its_own_today_is_kept(self):
        entries = self._standby()
        today = (2026, 12, 9)
        rebase_timetable(entries, _at(3, day=today))
        _only(entries, "reminders").mark_run(0.0, _at(6, 20, day=today))

        rebase_timetable(entries, _at(15, day=today))
        assert not _only(entries, "reminders").is_due(0.0, _at(15, day=today))

    def test_interval_tasks_are_left_alone(self):
        entries = self._standby()
        rebase_timetable(entries, _at(3, day=(2026, 12, 9)))
        assert _only(entries, "every_15").is_due(0.0, _at(3, day=(2026, 12, 9)))


@pytest.mark.unit
class TestBuild:
    def test_a_daily_task_with_no_set_time_keeps_its_interval(self):
        """A task added without a SCHEDULE entry still runs; it just drifts."""
        entry = _only(_timetable(_at(3), orphan=(86400, None)), "orphan")
        assert entry.set_time is None
        assert entry.is_due(0.0, _at(3))

    def test_a_short_interval_task_ignores_its_cron(self):
        """Its cron is a cadence, not a time of day."""
        entry = _only(_timetable(_at(3), poll=(900, {"cron": "*/15 * * * *"})), "poll")
        assert entry.set_time is None

    def test_an_unreadable_set_time_falls_back_to_the_interval(self):
        entry = _only(_timetable(_at(3), odd=(86400, {"cron": "0 6-8 * * *"})), "odd")
        assert entry.set_time is None


@pytest.mark.unit
class TestEveryRegisteredTask:
    """Against the real registries, so a new daily task is held to it."""

    def test_every_long_cadence_task_has_a_set_time_that_matches_it(self):
        from app.services.scheduled_tasks import SCHEDULE, TASK_INTERVALS_SECONDS

        problems = []
        for name, interval in TASK_INTERVALS_SECONDS.items():
            if interval < 86400:
                continue
            cron = (SCHEDULE.get(name) or {}).get("cron")
            try:
                set_time = parse_set_time(cron or "")
            except ValueError as exc:
                problems.append(f"{name}: {exc}")
                continue
            expected = {
                86400: "daily",
                604800: "weekly",
                2592000: "monthly",
            }.get(interval)
            if set_time.cadence != expected:
                problems.append(
                    f"{name}: interval {interval} but cron {cron!r} is "
                    f"{set_time.cadence}"
                )
        assert not problems, "\n".join(problems)


class _Result:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value


class _Db:
    def __init__(self, value=None, error=None):
        self._value, self._error = value, error

    async def execute(self, _stmt):
        if self._error:
            raise self._error
        return _Result(self._value)


@pytest.mark.unit
class TestDepartmentTimezone:
    async def test_the_department_s_own_timezone(self):
        assert await department_timezone(_Db("America/Los_Angeles"), NY) == LA

    async def test_no_timezone_set_is_the_scheduling_default(self):
        assert await department_timezone(_Db(None), LA) == NY

    async def test_a_nonsense_timezone_is_the_scheduling_default(self):
        assert await department_timezone(_Db("Mars/Olympus"), LA) == NY

    async def test_an_unreachable_database_keeps_the_last_answer(self):
        assert await department_timezone(_Db(error=OSError("down")), LA) == LA


@pytest.mark.integration
class TestDepartmentTimezoneQuery:
    async def test_reads_the_oldest_department(self, db_session):
        from app.models.user import Organization

        org = Organization(
            name="Timetable Test Dept",
            slug="timetable-test-dept",
            organization_type="fire_department",
            timezone="America/Denver",
            created_at=datetime(1990, 1, 1),
        )
        db_session.add(org)
        await db_session.flush()

        assert await department_timezone(db_session, NY) == ZoneInfo("America/Denver")


@pytest.mark.unit
class TestTheLoopUsesIt:
    def test_main_builds_its_schedule_from_the_timetable(self):
        from pathlib import Path

        source = (Path(__file__).resolve().parents[1] / "main.py").read_text()
        start = source.index("async def _scheduled_task_loop")
        end = source.index("_cron_task = asyncio.create_task")
        body = source[start:end]
        assert "build_timetable(" in body
        assert "department_timezone(" in body
        assert "entry.is_due(" in body
        assert "entry.mark_run(" in body

    def test_the_timetable_is_rebased_each_time_the_claim_is_won(self):
        from pathlib import Path

        source = (Path(__file__).resolve().parents[1] / "main.py").read_text()
        start = source.index("async def _scheduled_task_loop")
        end = source.index("async def _run_scheduled_task_cycles")
        body = source[start:end]
        claimed = body.index("Scheduled task runner started")
        assert "rebase_timetable(" in body[claimed - 600 : claimed + 600]


@pytest.mark.unit
class TestWhetherARunFailed:
    """A failed run is not recorded as the day's run, so a restart repeats it."""

    @pytest.mark.parametrize(
        "result",
        [
            {"task": "a", "error": "database went away"},
            {"task": "a", "total": 0, "errors": [{"org_id": "o", "error": "x"}]},
            {"task": "a", "organizations": [{"org_id": "o", "error": "x"}]},
            {"task": "a", "details": [{"org_id": "o"}, {"org_id": "p", "error": "x"}]},
            {"task": "paypal_capture_backfill", "recorded": 2, "failed": 1},
            {"task": "crr_resident_details_retention", "organizations_failed": 1},
            {"task": "a", "details": [{"org_id": "o", "email": "failed"}]},
        ],
    )
    def test_a_reported_error_is_a_failure(self, result):
        from app.services.scheduled_tasks import result_reports_error

        assert result_reports_error(result) is True

    @pytest.mark.parametrize(
        "result",
        [
            None,
            {"task": "a", "total": 3, "errors": []},
            {"task": "a", "organizations": [{"org_id": "o", "sent": 2}]},
            {"task": "a", "synced": 2, "failed": 0, "organizations_failed": 0},
            {"task": "a", "details": [{"org_id": "o", "type": "monthly"}]},
        ],
    )
    def test_a_clean_run_is_not(self, result):
        from app.services.scheduled_tasks import result_reports_error

        assert result_reports_error(result) is False


class TestTheRunSummary:
    """The loop logs a task's result only when it did something, by adding up
    its counts. ``retention_enforcement`` reports ``deleted`` per record class,
    and adding that dict to an int raised after the task had committed, so
    every successful run was logged as failed."""

    def test_counts_per_class_are_added_up(self):
        from app.services.scheduled_tasks import result_activity_total

        result = {"orgs_processed": 1, "deleted": {"o:a": 3, "o:b": 2}}
        assert result_activity_total(result) == 5

    def test_plain_counts(self):
        from app.services.scheduled_tasks import result_activity_total

        assert result_activity_total({"total_sent": 2, "alerts_sent": 1}) == 3

    def test_nothing_done_and_odd_values_are_zero(self):
        from app.services.scheduled_tasks import result_activity_total

        assert result_activity_total({"total_sent": 0, "deleted": {}}) == 0
        assert result_activity_total({"deleted": "n/a", "advanced": None}) == 0
        assert result_activity_total(None) == 0
