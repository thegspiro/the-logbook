"""How another application's hours rows are read, without a database."""

from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.schemas.outside_database import HoursMapping
from app.services.integration_services.outside_database import (
    ForeignKey,
    OutsideColumn,
    OutsideTable,
)
from app.services.outside_hours_mapping import (
    MAX_SOURCE_ID_CHARS,
    PulledRow,
    SkippedRow,
    hour_columns,
    mapping_digest,
    read_row,
    suggest_hours_mapping,
)

pytestmark = pytest.mark.unit

NY = ZoneInfo("America/New_York")


def _mapping(**changes) -> HoursMapping:
    values = {
        "table": "hour_logs",
        "id_column": "id",
        "membership_number": "badge",
        "start_column": "start_time",
        "end_column": "end_time",
        "kind_column": "activity",
        "kinds": {"Shift": "shift", "Meeting": "admin", "Lunch": "ignore"},
        "default_unit": "Station 1",
    }
    return HoursMapping(**{**values, **changes})


def _cells(**changes):
    values = {
        "id_column": 7,
        "membership_number": "101",
        "start_column": datetime(2026, 12, 1, 18, 0),
        "end_column": datetime(2026, 12, 2, 6, 0),
        "kind_column": "Shift",
    }
    return {**values, **changes}


def _pulled(result) -> PulledRow:
    assert isinstance(result, PulledRow), result
    return result


def _skipped(result) -> SkippedRow:
    assert isinstance(result, SkippedRow), result
    return result


class TestReadingARow:
    def test_an_overnight_shift(self):
        row = _pulled(read_row(_cells(), _mapping(), NY))
        assert row.source_id == "hour_logs:7"
        assert row.local_date == date(2026, 12, 1)
        assert row.raw["Date"] == "2026-12-01"
        assert row.raw["Start Time"] == "18:00"
        assert row.raw["End Time"] == "06:00"
        assert row.raw["Shift Hours"] == "12"
        assert row.raw["Unit"] == "Station 1"

    def test_utc_times_move_to_the_departments_day(self):
        row = _pulled(
            read_row(
                _cells(
                    start_column=datetime(2026, 12, 2, 1, 0),
                    end_column=datetime(2026, 12, 2, 3, 30),
                ),
                _mapping(times_in="utc"),
                NY,
            )
        )
        assert row.raw["Date"] == "2026-12-01"
        assert row.raw["Start Time"] == "20:00"
        assert row.raw["Shift Hours"] == "2.5"

    def test_a_timestamp_column_is_utc_whatever_the_mapping_says(self):
        row = _pulled(
            read_row(
                _cells(
                    start_column=datetime(2026, 12, 2, 1, 0),
                    end_column=datetime(2026, 12, 1, 22, 0),
                    hours_column=None,
                ),
                _mapping(),
                NY,
                frozenset({"start_column"}),
            )
        )
        assert row.raw["Start Time"] == "20:00"
        assert row.raw["Shift Hours"] == "2"

    def test_seconds_since_1970(self):
        row = _pulled(
            read_row(
                _cells(start_column=1_764_637_200, end_column=1_764_640_800),
                _mapping(),
                NY,
            )
        )
        assert row.raw["Date"] == "2025-12-01"
        assert row.raw["Start Time"] == "20:00"
        assert row.raw["Shift Hours"] == "1"

    def test_a_date_column_with_times_of_day_past_midnight(self):
        row = _pulled(
            read_row(
                _cells(
                    date_column=date(2026, 12, 1),
                    start_column=timedelta(hours=22),
                    end_column=timedelta(hours=2),
                ),
                _mapping(date_column="day"),
                NY,
            )
        )
        assert row.raw["Shift Hours"] == "4"

    def test_recorded_hours_win_and_minutes_are_converted(self):
        row = _pulled(
            read_row(
                _cells(hours_column=Decimal("90")),
                _mapping(hours_column="mins", hours_unit="minutes"),
                NY,
            )
        )
        assert row.raw["Shift Hours"] == "1.5"

    def test_each_admin_activity_has_its_own_column(self):
        mapping = _mapping()
        row = _pulled(read_row(_cells(kind_column=" meeting "), mapping, NY))
        assert row.raw["Administrative Hours: Meeting"] == "12"
        assert hour_columns(mapping) == {
            "Shift Hours": "shift",
            "Administrative Hours: Meeting": "admin",
        }

    @pytest.mark.parametrize(
        ("cells", "changes", "reason", "detail"),
        [
            ({"kind_column": "Lunch"}, {}, "ignored", ""),
            ({"kind_column": "Parade"}, {}, "new_activity", "Parade"),
            ({"kind_column": None}, {}, "new_activity", "(blank)"),
            ({"end_column": None}, {}, "unfinished", ""),
            (
                {"end_column": None, "hours_column": 0},
                {"hours_column": "hours"},
                "unfinished",
                "",
            ),
            ({"start_column": "soon"}, {}, "unreadable", "'soon' is not a date"),
            ({"start_column": None}, {}, "unreadable", "it has no date"),
            (
                {"end_column": datetime(2026, 11, 30)},
                {},
                "unreadable",
                "it ends before it starts",
            ),
            ({}, {"start_from": date(2026, 12, 2)}, "before_start", ""),
            (
                {"only_column": "draft"},
                {"only_column": "status", "only_values": ["approved"]},
                "ignored",
                "",
            ),
        ],
    )
    def test_rows_left_out(self, cells, changes, reason, detail):
        skipped = _skipped(read_row(_cells(**cells), _mapping(**changes), NY))
        assert skipped.reason == reason
        assert detail in skipped.detail
        assert bool(detail) == bool(skipped.detail)

    def test_a_long_id_still_fits_the_ledger(self):
        row = _pulled(read_row(_cells(id_column="x" * 200), _mapping(), NY))
        again = _pulled(read_row(_cells(id_column="x" * 200), _mapping(), NY))
        assert len(row.source_id) <= MAX_SOURCE_ID_CHARS
        assert row.source_id == again.source_id

    def test_training_is_named_by_its_subject_then_its_note(self):
        mapping = _mapping(fixed_kind="training", kind_column=None, kinds={})
        named = _pulled(read_row(_cells(subject_column="EMT-B"), mapping, NY))
        noted = _pulled(read_row(_cells(description_column="Ropes"), mapping, NY))
        assert named.raw["Training Subject"] == "EMT-B"
        assert noted.raw["Training Subject"] == "Ropes"


class TestWhatCountsAsAChange:
    def test_a_members_new_email_is_not_a_change_to_their_hours(self):
        before = _pulled(
            read_row(_cells(member_link=3, email="a@x.org"), _mapping(), NY)
        )
        after = _pulled(
            read_row(_cells(member_link=3, email="b@x.org"), _mapping(), NY)
        )
        assert before.content_hash == after.content_hash

    def test_hours_moved_to_someone_else_are(self):
        before = _pulled(read_row(_cells(member_link=3), _mapping(), NY))
        after = _pulled(read_row(_cells(member_link=4), _mapping(), NY))
        assert before.content_hash != after.content_hash

    def test_leaving_rows_out_does_not_make_the_rest_read_differently(self):
        later = _mapping(start_from=date(2026, 1, 1))
        assert mapping_digest(_mapping()) == mapping_digest(later)
        other = _mapping(hours_column="hours")
        assert mapping_digest(_mapping()) != mapping_digest(other)


class TestTheMapping:
    @pytest.mark.parametrize(
        ("changes", "message"),
        [
            ({"membership_number": None}, "who the member is"),
            ({"membership_number": "  "}, "who the member is"),
            ({"start_column": None}, "the date or the start time"),
            ({"end_column": None}, "holds the hours"),
            ({"kind_column": None}, "one kind of hours"),
            ({"fixed_kind": "shift"}, "one kind of hours"),
            ({"kinds": {"Lunch": "ignore"}}, "at least one activity"),
            ({"link_column": "member_id"}, "look members up"),
            ({"only_column": "status"}, "which values"),
            ({"unknown": "x"}, "Extra inputs"),
        ],
    )
    def test_refused(self, changes, message):
        with pytest.raises(ValidationError, match=message):
            _mapping(**changes)


def _table(name: str, *columns: tuple[str, str], view: bool = False) -> OutsideTable:
    return OutsideTable(
        name=name,
        is_view=view,
        estimated_rows=10,
        comment="",
        columns=tuple(
            OutsideColumn(
                name=column,
                data_type=kind,
                column_type=kind,
                nullable=True,
                primary_key=column.lower() == "id",
                comment="",
            )
            for column, kind in columns
        ),
    )


MEMBERS = _table(
    "members",
    ("id", "int"),
    ("first_name", "varchar"),
    ("last_name", "varchar"),
    ("badge", "varchar"),
    ("email", "varchar"),
)
EVENTS = _table(
    "events", ("id", "int"), ("title", "varchar"), ("start_time", "datetime")
)


class TestSuggesting:
    def test_a_declared_link(self):
        hours = _table(
            "hour_logs",
            ("id", "int"),
            ("who", "int"),
            ("activity", "varchar"),
            ("start_time", "datetime"),
            ("end_time", "datetime"),
            ("hours", "decimal"),
            ("note", "text"),
        )
        guess = suggest_hours_mapping(
            [EVENTS, hours, MEMBERS], [ForeignKey("hour_logs", "who", "members", "id")]
        )
        assert guess is not None
        assert guess["table"] == "hour_logs"
        assert (guess["link_column"], guess["member_table"], guess["member_key"]) == (
            "who",
            "members",
            "id",
        )
        assert guess["membership_number"] == "badge"
        assert guess["start_column"] == "start_time"
        assert guess["end_column"] == "end_time"
        assert guess["hours_column"] == "hours"
        assert guess["kind_column"] == "activity"
        assert guess["description_column"] == "note"

    def test_camel_case_names_with_no_declared_link(self):
        hours = _table(
            "TimeEntries",
            ("id", "int"),
            ("memberId", "int"),
            ("clockIn", "datetime"),
            ("clockOut", "datetime"),
            ("totalMinutes", "int"),
        )
        guess = suggest_hours_mapping([hours, MEMBERS], [])
        assert guess is not None
        assert guess["link_column"] == "memberId"
        assert guess["start_column"] == "clockIn"
        assert guess["end_column"] == "clockOut"
        assert guess["hours_column"] == "totalMinutes"
        assert guess["hours_unit"] == "minutes"

    def test_nothing_like_hours(self):
        assert suggest_hours_mapping([EVENTS, MEMBERS], []) is None
