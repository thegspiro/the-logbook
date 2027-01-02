"""Matching another application's events to the department's own."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.services.outside_event_match import (
    OurEvent,
    SourceEvent,
    match_event,
    name_likeness,
)

pytestmark = pytest.mark.unit

NY = ZoneInfo("America/New_York")
# 19:00 in New York.
EVENING = datetime(2027, 3, 10, 0, 0, tzinfo=timezone.utc)


def _theirs(title: str = "Monthly Drill", start: datetime = EVENING) -> SourceEvent:
    return SourceEvent(id="9", title=title, starts_at=start, ends_at=None)


def _ours(event_id: str, title: str, **offset: int) -> OurEvent:
    return OurEvent(id=event_id, title=title, starts_at=EVENING + timedelta(**offset))


class TestNames:
    @pytest.mark.parametrize(
        ("one", "other"),
        [
            ("Monthly Drill", "monthly drill!"),
            ("Monthly Drill", "Drill - Monthly (March 9)"),
            ("Open House 2027", "The Open House"),
        ],
    )
    def test_the_same_event(self, one, other):
        assert name_likeness(one, other) >= 0.8

    def test_different_events(self):
        assert name_likeness("Monthly Drill", "Pancake Breakfast") < 0.55

    def test_a_name_with_no_letters_matches_nothing(self):
        assert name_likeness("!!!", "Drill") == 0


class TestMatching:
    def test_one_like_it_that_evening_is_clear(self):
        found = match_event(
            _theirs(),
            [_ours("a", "Drill, monthly", minutes=30), _ours("b", "Bingo", minutes=0)],
            NY,
        )
        assert found.clear == "a"

    def test_two_like_it_are_for_a_person(self):
        found = match_event(
            _theirs(),
            [_ours("a", "Monthly Drill"), _ours("b", "Monthly drill", minutes=30)],
            NY,
        )
        assert found.clear is None
        assert found.suggestions == ["a", "b"]

    def test_the_right_name_on_another_day_is_only_a_suggestion(self):
        found = match_event(_theirs(), [_ours("a", "Monthly Drill", days=1)], NY)
        assert found.clear is None
        assert found.suggestions == ["a"]

    def test_the_right_time_under_another_name_is_only_a_suggestion(self):
        found = match_event(_theirs(), [_ours("a", "Hose testing")], NY)
        assert found.clear is None
        assert found.suggestions == ["a"]

    def test_an_event_already_standing_for_another_is_not_linked_again(self):
        ours = [_ours("a", "Monthly Drill")]
        assert match_event(_theirs(), ours, NY, frozenset({"a"})).clear is None

    def test_the_day_is_the_departments(self):
        # 23:30 and 00:15 in New York are two dates, though one date in UTC.
        late = datetime(2027, 3, 10, 4, 30, tzinfo=timezone.utc)
        ours = [OurEvent("a", "Monthly Drill", late + timedelta(minutes=45))]
        assert match_event(_theirs(start=late), ours, NY).clear is None

    def test_a_time_from_mysql_without_a_zone_is_utc(self):
        ours = [OurEvent("a", "Monthly Drill", EVENING.replace(tzinfo=None))]
        assert match_event(_theirs(), ours, NY).clear == "a"

    def test_nothing_near(self):
        found = match_event(_theirs(), [_ours("a", "Monthly Drill", days=28)], NY)
        assert found.clear is None
        assert found.suggestions == []
