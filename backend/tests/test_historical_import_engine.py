"""The rules a historical data import reads a previous system's export by.

Pure-function tests over ``historical_import_engine``: no database. The header
row and cell shapes here are the ones a real department export uses — one
column per kind of hour, military times written past 2400, a date column
carrying a midnight timestamp — because those are what the rules exist for.
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.services import historical_import_engine as engine
from app.services import shift_history_import_engine as shift_engine

pytestmark = pytest.mark.unit

HEADERS = [
    "AdminActivity",
    "PubEdDescription",
    "OperationSanta",
    "FCVFDCoMeeting",
    "VID",
    "Date",
    "Start",
    "End",
    "Standby",
    "Training",
    "Admin",
    "PubEd",
    "Recall",
    "UniqueID",
    "EMSCalls",
    "FireCalls",
    "UnitStaffed",
]
CALL_TYPES = [{"slug": "ems", "label": "EMS"}, {"slug": "fire", "label": "Fire"}]
SETTINGS = engine.Settings(
    column_mapping={
        "membership_number": "VID",
        "date": "Date",
        "start_time": "Start",
        "end_time": "End",
        "source_id": "UniqueID",
        "unit": "UnitStaffed",
    },
    hour_columns={
        "Standby": engine.SHIFT,
        "Training": engine.TRAINING,
        "Admin": engine.ADMIN,
        "PubEd": engine.ADMIN,
        "Recall": engine.ON_CALL,
    },
    call_columns={"EMSCalls": "ems", "FireCalls": "fire"},
)


def _raw(**cells: str) -> dict:
    base = {header: "" for header in HEADERS}
    base.update(
        {
            "VID": "6178",
            "Date": "2015-11-08 00:00:00.000",
            "Start": "1930",
            "End": "2130",
            "UniqueID": "81395",
        }
    )
    base.update(cells)
    return base


def _route(line: int = 2, **cells: str) -> engine.RowRouting:
    return engine.route_row(
        engine.RowInput(id=f"r{line}", line_number=line, raw=_raw(**cells)), SETTINGS
    )


class TestDetection:
    def test_a_department_export_is_read_without_mapping(self):
        mapping = engine.detect_column_mapping(HEADERS)
        assert mapping == SETTINGS.column_mapping

    def test_hours_columns_are_recognised_by_kind(self):
        taken = list(engine.detect_column_mapping(HEADERS).values())
        assert engine.detect_hour_columns(HEADERS, taken) == SETTINGS.hour_columns

    def test_call_columns_match_the_departments_call_types(self):
        assert engine.detect_call_columns(HEADERS, CALL_TYPES) == SETTINGS.call_columns

    def test_a_call_column_for_a_type_the_department_lacks_is_left_alone(self):
        assert engine.detect_call_columns(["HazmatCalls"], CALL_TYPES) == {}


class TestRouting:
    def test_one_nonzero_column_is_one_record_keeping_its_id(self):
        routing = _route(Admin="2.0", Standby="0.0", Training="0.0")
        assert [i.record_type for i in routing.items] == [engine.ADMIN]
        item = routing.items[0]
        assert item.source_id == "81395"
        assert item.minutes == 120
        assert item.local_date == date(2015, 11, 8)

    def test_recall_routes_as_on_call(self):
        assert _route(Recall="10.0").items[0].record_type == engine.ON_CALL

    def test_a_row_with_no_hours_is_skipped(self):
        routing = _route(Standby="0.0", Admin="")
        assert routing.items == []
        assert routing.skipped_reason == "No hours recorded."

    def test_hours_in_two_columns_become_two_records_with_distinct_ids(self):
        routing = _route(Standby="12", Training="2")
        assert sorted(i.source_id for i in routing.items) == [
            "81395#Standby",
            "81395#Training",
        ]

    def test_unreadable_hours_is_an_error(self):
        routing = _route(Standby="twelve")
        assert routing.errors == ["Standby 'twelve' is not a number of hours."]
        assert routing.items == []

    # App review B15 pass 7: float() reads "inf" and "nan". An infinite cell
    # raised OverflowError out of routing and failed the whole upload with a
    # 500; a NaN cell was dropped without a word.
    @pytest.mark.parametrize("cell", ["inf", "-inf", "Infinity", "nan", "NaN"])
    def test_a_non_finite_hours_cell_is_an_error(self, cell):
        routing = _route(Standby=cell)
        assert routing.errors == [f"Standby '{cell}' is not a number of hours."]
        assert routing.items == []

    def test_ignored_columns_are_not_read(self):
        settings = engine.Settings(
            column_mapping=SETTINGS.column_mapping,
            hour_columns={"Standby": engine.IGNORE},
            call_columns={},
        )
        routing = engine.route_row(
            engine.RowInput(id="r", line_number=2, raw=_raw(Standby="12")), settings
        )
        assert routing.skipped_reason == "No hours recorded."

    def test_a_row_without_an_id_column_gets_a_stable_fingerprint(self):
        first = engine.fingerprint(_raw(Standby="12"))
        assert first == engine.fingerprint(_raw(Standby="12"))
        assert first != engine.fingerprint(_raw(Standby="13"))
        assert first.startswith("row:")


class TestCleanUp:
    def test_recorded_hours_that_disagree_with_the_clock_are_noted(self):
        item = _route(Start="1015", End="1345", Training="4.0").items[0]
        assert (
            "hours_differ",
            "Recorded hours (4) used instead of the clock times (3.5 h).",
        ) in item.notes
        assert item.minutes == 240

    def test_an_overnight_shift_is_noted(self):
        item = _route(Start="1800", End="0800", Standby="14").items[0]
        assert ("next_day", "Ends the next day.") in item.notes

    def test_an_end_written_past_2400_is_read_as_the_next_days_clock(self):
        item = _route(Start="2200", End="2445", Standby="2.75").items[0]
        assert item.end_cell == "0045"
        assert item.local_date == date(2015, 11, 8)
        assert not any(kind == "hours_differ" for kind, _ in item.notes)

    def test_a_start_written_past_2400_moves_to_the_next_day(self):
        item = _route(Start="2400", End="0800", Standby="8").items[0]
        assert item.start_cell == "0000"
        assert item.local_date == date(2015, 11, 9)
        assert any(kind == "past_midnight" for kind, _ in item.notes)

    @pytest.mark.parametrize("cell", ["1930", "0700", "2359", "7:00", "4800"])
    def test_ordinary_times_are_left_alone(self, cell):
        assert engine.normalize_clock_cell(cell) == (cell, False)

    def test_the_summary_counts_types_and_clean_up(self):
        routings = [
            _route(2, Standby="12", UniqueID="1", Start="0700", End="1900"),
            _route(3, Admin="2", UniqueID="2", Start="1015", End="1345"),
            _route(4, UniqueID="3"),
        ]
        summary = engine.summarize(routings)
        assert summary["types"]["shift"]["records"] == 1
        assert summary["types"]["admin"]["hours"] == 2
        assert summary["types"]["shift"]["first_date"] == "2015-11-08"
        assert summary["skipped"] == 1
        assert summary["notes"]["hours_differ"]["count"] == 1


class TestShiftBatches:
    def _rows(self, specs):
        rows, routings = [], []
        for line, (day, column, uid) in enumerate(specs, start=2):
            row = engine.RowInput(
                id=f"r{line}",
                line_number=line,
                raw=_raw(Date=day, UniqueID=uid, **{column: "12"}),
            )
            rows.append(row)
            routings.append(engine.route_row(row, SETTINGS))
        return rows, routings

    def test_only_shift_and_on_call_rows_are_batched(self):
        rows, routings = self._rows(
            [
                ("2015-01-05", "Standby", "1"),
                ("2015-01-06", "Training", "2"),
                ("2015-01-07", "Recall", "3"),
            ]
        )
        batches = engine.build_shift_batches(rows, routings, SETTINGS)
        assert len(batches) == 1
        assert sorted(values["duty_type"] for _, values in batches[0].rows) == [
            shift_engine.DUTY_IN_STATION,
            shift_engine.DUTY_ON_CALL,
        ]

    def test_months_are_packed_whole_up_to_the_target(self):
        specs = [("2015-01-05", "Standby", "a1"), ("2015-01-06", "Standby", "a2")]
        specs += [("2015-02-05", "Standby", "b1"), ("2015-03-05", "Standby", "c1")]
        rows, routings = self._rows(specs)
        batches = engine.build_shift_batches(rows, routings, SETTINGS, target_rows=3)
        assert [b.label for b in batches] == ["2015-01 to 2015-02", "2015-03"]
        assert [len(b.rows) for b in batches] == [3, 1]

    def test_rows_already_imported_are_left_out(self):
        rows, routings = self._rows(
            [("2015-01-05", "Standby", "1"), ("2015-01-06", "Standby", "2")]
        )
        batches = engine.build_shift_batches(
            rows, routings, SETTINGS, already_imported=frozenset({"1"})
        )
        assert [values["source_id"] for _, values in batches[0].rows] == ["2"]

    def test_undated_rows_get_a_batch_of_their_own(self):
        rows, routings = self._rows([("not a date", "Standby", "1")])
        batches = engine.build_shift_batches(rows, routings, SETTINGS)
        assert batches[0].label == "rows without a date"

    def test_a_batch_row_speaks_the_shift_imports_field_names(self):
        row = engine.RowInput(
            id="r2",
            line_number=2,
            raw=_raw(
                Start="2200",
                End="2445",
                Standby="2.75",
                EMSCalls="2",
                UnitStaffed="LA106",
            ),
        )
        routing = engine.route_row(row, SETTINGS)
        values = engine.shift_row(row.raw, routing.items[0], SETTINGS)
        assert values == {
            "membership_number": "6178",
            "start_time": "2200",
            "end_time": "0045",
            "unit": "LA106",
            "date": "2015-11-08",
            "hours": "2.75",
            "duty_type": "in_station",
            "source_id": "81395",
            "calls:ems": "2",
            "calls:fire": "",
        }
        assert set(engine.shift_column_mapping(SETTINGS)) == set(values)


class TestAdminHours:
    ADMIN = engine.AdminSettings(
        description_columns=["AdminActivity", "PubEdDescription"],
        flag_categories=[
            ("OperationSanta", "cat-santa"),
            ("FCVFDCoMeeting", "cat-meet"),
        ],
        default_categories={"Admin": "cat-admin", "PubEd": "cat-outreach"},
    )

    def _item(self, **cells: str) -> tuple:
        raw = _raw(**cells)
        routing = engine.route_row(
            engine.RowInput(id="r", line_number=2, raw=raw), SETTINGS
        )
        return raw, routing.items[0]

    def test_the_first_set_flag_decides_the_category(self):
        raw, item = self._item(Admin="2", OperationSanta="1", FCVFDCoMeeting="1")
        assert engine.admin_category(raw, item, self.ADMIN) == "cat-santa"

    def test_without_a_flag_the_hours_column_decides(self):
        raw, item = self._item(PubEd="3")
        assert engine.admin_category(raw, item, self.ADMIN) == "cat-outreach"

    @pytest.mark.parametrize("cell", ["1", "Yes", "TRUE", "x"])
    def test_flag_spellings(self, cell):
        assert engine.is_flag_set(cell)

    @pytest.mark.parametrize("cell", ["0", "", "no", "False"])
    def test_unset_flag_spellings(self, cell):
        assert not engine.is_flag_set(cell)

    def test_the_first_non_empty_description_is_used(self):
        raw, _ = self._item(
            Admin="2", AdminActivity="", PubEdDescription="Birthday party"
        )
        assert engine.admin_description(raw, self.ADMIN) == "Birthday party"

    def test_stored_settings_survive_a_malformed_rule(self):
        stored = {
            "description_columns": ["AdminActivity"],
            "flag_categories": [
                {"column": "BDParty"},
                {"column": "OpenHouse", "category_id": "c"},
            ],
            "default_categories": "nonsense",
        }
        settings = engine.AdminSettings.from_stored(stored)
        assert list(settings.flag_categories) == [("OpenHouse", "c")]
        assert dict(settings.default_categories) == {}

    def test_an_entry_spans_its_clock_times_in_the_import_zone(self):
        from zoneinfo import ZoneInfo

        _, item = self._item(Admin="2", Start="2100", End="2445")
        start, end = engine.entry_span(item, ZoneInfo("America/New_York"))
        assert start.isoformat() == "2015-11-09T02:00:00+00:00"
        assert end.isoformat() == "2015-11-09T05:45:00+00:00"

    def test_an_end_past_2400_is_the_next_day_even_when_it_reads_later(self):
        """2445 is 00:45 the next day, although 00:45 follows a 00:00 start."""
        from zoneinfo import ZoneInfo

        _, item = self._item(Admin="24", Start="0000", End="2445")
        start, end = engine.entry_span(item, ZoneInfo("UTC"))
        assert end - start == timedelta(hours=24, minutes=45)
        notes = dict(item.notes)
        assert notes["next_day"] == "Ends the next day."
        assert "(24.75 h)" in notes["hours_differ"]

    def test_an_entry_without_times_runs_its_hours_from_midnight(self):
        from zoneinfo import ZoneInfo

        _, item = self._item(Admin="1.5", Start="", End="")
        start, end = engine.entry_span(item, ZoneInfo("UTC"))
        assert (end - start).total_seconds() == 90 * 60

    def test_member_fields_use_the_shift_imports_keys(self):
        values = engine.member_values(_raw(), SETTINGS)
        assert shift_engine.identity_from_values(values).key == "number:6178"


class TestTraining:
    SETTINGS = engine.TrainingSettings(
        subject_column="TrainingSubject",
        instructor_column="TrainingInstructor",
        taught_column="Instructor",
    )

    def test_the_departments_training_columns_are_detected(self):
        detected = engine.detect_training_settings(
            [
                "VID",
                "TrainingSubject",
                "TrainingInstructor",
                "Instructor",
                "CompanyDrill",
            ]
        )
        assert (
            detected.subject_column,
            detected.instructor_column,
            detected.taught_column,
        ) == (
            "TrainingSubject",
            "TrainingInstructor",
            "Instructor",
        )

    @pytest.mark.parametrize(
        "instructor",
        [
            "Target Solutions",
            "TargetSolutions",
            "FCVFD/Targetsolutions",
            "Vector Online",
            "TS",
        ],
    )
    def test_provider_spellings_are_recognised(self, instructor):
        assert engine.is_provider_row(instructor, self.SETTINGS)

    @pytest.mark.parametrize("instructor", ["Schomburg", "NVCC", "Tsai", ""])
    def test_other_instructors_are_not_providers(self, instructor):
        assert not engine.is_provider_row(instructor, self.SETTINGS)

    def test_a_member_who_taught_and_wrote_me_is_named(self):
        raw = {"TrainingInstructor": "me", "Instructor": "1"}
        assert engine.record_instructor(raw, self.SETTINGS, "Sam Lee") == "Sam Lee"

    def test_a_named_instructor_is_kept_as_written(self):
        raw = {"TrainingInstructor": "Schomburg", "Instructor": "1"}
        assert engine.record_instructor(raw, self.SETTINGS, "Sam Lee") == "Schomburg"

    def test_me_on_a_row_the_member_attended_is_not_rewritten(self):
        raw = {"TrainingInstructor": "me", "Instructor": "0"}
        assert engine.record_instructor(raw, self.SETTINGS, "Sam Lee") == "me"

    def test_subject_spellings_share_one_key(self):
        assert engine.subject_key("EMT-B ") == engine.subject_key("emt b")

    def test_a_synced_record_a_day_either_side_matches(self):
        day = date(2024, 3, 10)
        assert engine.provider_match(day, [date(2024, 3, 11)])
        assert not engine.provider_match(day, [date(2024, 3, 12)])

    def test_stored_settings_drop_an_unknown_action(self):
        settings = engine.TrainingSettings.from_stored(
            {
                "unmatched_provider_action": "maybe",
                "subject_courses": {"cpr": "c1", "": "x"},
            }
        )
        assert settings.unmatched_provider_action is None
        assert dict(settings.subject_courses) == {"cpr": "c1"}


class TestMeetingRules:
    """Which rows of the export are a member at a business meeting."""

    SCHEDULE = engine.MeetingSettings(mode=engine.MEETING_MODE_SCHEDULE, column="")

    @staticmethod
    def _item(day, record_type=engine.ADMIN, start="", end=""):
        return engine.RoutedItem(
            row_id="r",
            line_number=2,
            record_type=record_type,
            hours_column="Admin",
            hours_cell="1",
            minutes=60,
            source_id="s",
            local_date=day,
            start_cell=start,
            end_cell=end,
        )

    def test_nth_weekday_second_monday(self):
        assert engine.nth_weekday(2026, 12, 0, 2) == date(2026, 12, 14)

    def test_last_week_picks_the_fifth_monday(self):
        assert engine.nth_weekday(2026, 6, 0, -1) == date(2026, 6, 29)
        assert engine.nth_weekday(2026, 6, 0, 4) == date(2026, 6, 22)

    def test_scheduled_date(self):
        assert engine.is_scheduled_date(date(2026, 12, 14), self.SCHEDULE)
        assert not engine.is_scheduled_date(date(2026, 12, 7), self.SCHEDULE)

    def test_window_overlap_edges(self):
        s = self.SCHEDULE
        assert engine.overlaps_window("19:00", "20:00", s) is False
        assert engine.overlaps_window("21:00", "22:00", s) is False
        assert engine.overlaps_window("20:59", "22:00", s) is True
        assert engine.overlaps_window("1930", "2115", s) is True

    def test_a_row_past_midnight_still_overlaps(self):
        assert engine.overlaps_window("19:00", "01:00", self.SCHEDULE) is True

    def test_unreadable_times_are_unknown(self):
        assert engine.overlaps_window("", "21:00", self.SCHEDULE) is None

    def test_schedule_row_with_times_must_overlap(self):
        day = date(2026, 12, 14)
        evening = self._item(day, engine.SHIFT, "19:30", "21:15")
        daytime = self._item(day, engine.SHIFT, "08:00", "16:00")
        assert engine.is_meeting_row({}, evening, self.SCHEDULE)
        assert not engine.is_meeting_row({}, daytime, self.SCHEDULE)

    def test_schedule_row_without_times_counts_only_if_admin(self):
        day = date(2026, 12, 14)
        assert engine.is_meeting_row({}, self._item(day, engine.ADMIN), self.SCHEDULE)
        assert not engine.is_meeting_row(
            {}, self._item(day, engine.TRAINING), self.SCHEDULE
        )

    def test_a_known_bound_outside_the_window_rules_admin_out(self):
        day = date(2026, 12, 14)
        started_late = self._item(day, engine.ADMIN, start="22:00")
        ended_early = self._item(day, engine.ADMIN, end="19:30")
        assert not engine.is_meeting_row({}, started_late, self.SCHEDULE)
        assert not engine.is_meeting_row({}, ended_early, self.SCHEDULE)

    def test_a_known_bound_inside_the_window_keeps_admin(self):
        day = date(2026, 12, 14)
        assert engine.is_meeting_row(
            {}, self._item(day, engine.ADMIN, start="20:15"), self.SCHEDULE
        )
        assert engine.is_meeting_row(
            {}, self._item(day, engine.ADMIN, end="20:45"), self.SCHEDULE
        )
        assert not engine.is_meeting_row(
            {}, self._item(day, engine.TRAINING, start="20:15"), self.SCHEDULE
        )

    def test_an_end_written_past_midnight_is_after_the_meeting(self):
        # "2430" is 00:30 the next day: the row ran through the evening.
        (item,) = _route(Date="2026-12-14", Start="", End="2430", Admin="4").items
        assert item.end_cell == "0030"
        assert engine.is_meeting_row({}, item, self.SCHEDULE)
        (early,) = _route(Date="2026-12-14", Start="", End="1930", Admin="4").items
        assert not engine.is_meeting_row({}, early, self.SCHEDULE)

    def test_a_row_ending_the_next_morning_spans_the_meeting(self):
        # 0700 to "3200" is 07:00 to 08:00 the next day: it covers 20:00.
        (item,) = _route(Date="2026-12-14", Start="0700", End="3200", Admin="25").items
        assert (item.end_cell, item.end_next_day) == ("0800", True)
        assert engine.is_meeting_row({}, item, self.SCHEDULE)

    def test_a_row_with_both_clocks_past_midnight_stays_in_the_morning(self):
        # Sunday 2500 to 2700 is Monday 01:00 to 03:00, not Monday evening.
        (item,) = _route(Date="2026-12-13", Start="2500", End="2700", Admin="2").items
        assert (item.local_date, item.start_cell, item.end_cell) == (
            date(2026, 12, 14),
            "0100",
            "0300",
        )
        assert not item.end_next_day
        assert not engine.is_meeting_row({}, item, self.SCHEDULE)

    def test_schedule_row_on_another_day_never_counts(self):
        item = self._item(date(2026, 12, 7), engine.ADMIN, "20:00", "21:00")
        assert not engine.is_meeting_row({}, item, self.SCHEDULE)

    def test_column_mode_reads_the_flag(self):
        s = engine.MeetingSettings(
            mode=engine.MEETING_MODE_COLUMN, column="BusinessMeeting"
        )
        item = self._item(date(2026, 12, 7))
        assert engine.is_meeting_row({"BusinessMeeting": "Y"}, item, s)
        assert not engine.is_meeting_row({"BusinessMeeting": ""}, item, s)

    def test_detection_prefers_a_meeting_column(self):
        found = engine.detect_meeting_settings(["Date", "Business Meeting"])
        assert (found.mode, found.column) == ("column", "Business Meeting")
        assert engine.detect_meeting_settings(HEADERS).column == "FCVFDCoMeeting"
        assert engine.detect_meeting_settings(["Date", "Hours"]).mode == "schedule"

    def test_stored_settings_are_read_defensively(self):
        s = engine.MeetingSettings.from_stored(
            {"mode": "schedule", "week": 9, "start": "bad", "min_members": 0}
        )
        assert (s.week, s.start, s.min_members) == (2, engine.time(20), 1)
        assert s.end == engine.time(21)
        assert engine.MeetingSettings.from_stored(s.to_stored()) == s
        assert engine.MeetingSettings.from_stored(None).mode == "schedule"

    def test_source_id(self):
        # Keyed on the UTC start, so a change of department timezone, which
        # moves the meeting's date, leaves its key alone.
        eastern = ZoneInfo("America/New_York")
        starts = datetime(2026, 1, 12, 19, 30, tzinfo=eastern)
        assert engine.meeting_source_id(starts) == "meeting:2026-01-13T00:30Z"

    def test_source_id_of_a_meeting_no_row_timed(self):
        # The file's date, which an edit to the schedule's window cannot move.
        assert engine.meeting_source_id(date(2026, 1, 12)) == "meeting:2026-01-12"

    def test_a_day_qualifies_on_distinct_members(self):
        day = engine.MeetingDay(day=date(2026, 1, 12), user_ids={"a", "b"})
        assert not day.qualifies(3)
        day.user_ids.add("c")
        assert day.qualifies(3)
