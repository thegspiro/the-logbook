"""A historical-import repeat is the same course, not the same course name.

The catalog allows two courses with one name (told apart by code), and the
import resolves a row's course by code before name. So when the row and the
earlier record both carry a course id, the ids decide; the name is compared
only when one side has no id (a free-text record, or a row whose course the
catalog did not match).
"""

from datetime import date

import pytest

from app.services.training_import_rows import (
    RepeatCheck,
    _Prior,
    hours_between,
    parse_hours_text,
)
from tests.cpu_time_support import cpu_time

pytestmark = pytest.mark.unit

DAY = date(2026, 3, 1)


def _check(prior: _Prior, course_id, course_name="Pump Ops", hours=3.0):
    return RepeatCheck({("user-1", DAY): [prior]}).check(
        2, "user-1", DAY, course_id, course_name, hours
    )


def test_a_namesake_course_is_held_for_review_not_passed_or_blocked():
    """Course B shares course A's name. The row may be a genuinely different
    course (so not a repeat that cannot be imported), or a re-upload whose
    code now resolves to B because A was deactivated (so not a new record
    either, or the training counts twice). The officer decides."""
    prior = _Prior("course-a", "pump ops", 3.0)
    duplicate, review = _check(prior, "course-b")
    assert duplicate is None
    assert review is not None
    assert "another course with the same name" in review


def test_the_same_catalog_course_is_a_repeat():
    prior = _Prior("course-a", "pump ops", 3.0)
    duplicate, review = _check(prior, "course-a", course_name="Renamed")
    assert duplicate is not None
    assert review is None


@pytest.mark.parametrize(
    ("prior_id", "row_id"),
    [(None, "course-a"), ("course-a", None), (None, None)],
)
def test_without_an_id_on_both_sides_the_name_decides(prior_id, row_id):
    prior = _Prior(prior_id, "pump ops", 3.0)
    duplicate, _ = _check(prior, row_id)
    assert duplicate is not None
    assert _check(prior, row_id, course_name="Ladder Ops") == (None, None)


def test_two_file_rows_for_different_catalog_courses_are_not_a_repeat():
    repeats = RepeatCheck({})
    assert repeats.check(2, "user-1", DAY, "course-a", "Pump Ops", 3.0) == (
        None,
        None,
    )
    repeats.add(2, "user-1", DAY, "course-a", "Pump Ops", 3.0)
    assert repeats.check(3, "user-1", DAY, "course-b", "Pump Ops", 3.0) == (
        None,
        None,
    )


def test_many_rows_for_one_member_and_day_are_checked_in_linear_time():
    """Security review: every row compared with every earlier row for the
    same member and day made one small upload quadratic work on the worker
    (8,000 rows of one course with distinct hours took about 29 seconds).
    The earlier rows are indexed, so each check is constant work."""
    repeats = RepeatCheck({})
    with cpu_time() as taken:
        for row in range(20_000):
            repeats.check(row + 2, "user-1", DAY, None, "Pump Ops", 1 + row / 100)
            repeats.add(row + 2, "user-1", DAY, None, "Pump Ops", 1 + row / 100)
    assert taken.seconds < 2.0


def test_unreadable_times_are_refused_without_trying_every_format():
    """Security review: an unreadable start or end time was tried against six
    clock formats and thirty date-and-time formats in turn, so a small file
    of them held the worker for seconds. Each is now read in one pass."""
    with cpu_time() as taken:
        for row in range(20_000):
            with pytest.raises(ValueError, match="Unreadable start time"):
                hours_between(f"2024-01-01 99:{row % 60:02d} XM", "10:00")
    assert taken.seconds < 1.0


@pytest.mark.parametrize(
    ("start", "end"),
    [
        ("12/ 5/2025 8:00 AM", "12/ 5/2025 11:30 AM"),
        ("2025/12/ 5 08:00", "2025/12/ 5 11:30"),
        ("12-5-2025 8:00", "12- 5-2025 11:30"),
    ],
)
def test_a_space_padded_day_is_read_as_the_old_formats_read_it(start, end):
    """strptime's %d takes " 5" for 5, so a spreadsheet that pads the day
    with a space was readable before the one-pass parser and stays so."""
    assert hours_between(start, end) == 3.5


def test_an_overlong_hours_cell_is_refused_before_it_is_read():
    """Security review: a malformed hours cell was converted and matched
    against four patterns whatever its length, and the refusal echoed the
    whole cell back to the preview. A cell longer than any duration is now
    refused on its length, and the message names the length, not the text."""
    cell = "9" * 131_000 + "x"
    with cpu_time() as taken:
        for _ in range(200):
            with pytest.raises(ValueError, match="^Hours too long to read") as raised:
                parse_hours_text(cell)
    assert taken.seconds < 0.5
    assert len(str(raised.value)) < 100


def test_a_row_is_compared_only_with_rows_added_as_imported():
    """Asking about a row records nothing: a row held for review or refused
    must not shut out a later row offering the same record."""
    repeats = RepeatCheck({})
    repeats.check(2, "user-1", DAY, None, "Pump Ops", 3.0)
    assert repeats.check(3, "user-1", DAY, None, "Pump Ops", 3.0) == (None, None)

    repeats.add(2, "user-1", DAY, None, "Pump Ops", 3.0)
    assert repeats.check(4, "user-1", DAY, None, "Pump Ops", 3.0) == (
        "Same as row 2 in this file",
        None,
    )
