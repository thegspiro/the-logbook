"""Checking import rows against a member's stored records for a day.

``RepeatCheck`` indexes stored records by course, so a row's check does not
scan every record for the member and date: one upload naming many distinct
courses for one member and day tied up the worker for seconds (security
review). The answers must not change, so the index is compared with a plain
scan of the same records in load order.
"""

import random
import time
from datetime import date
from typing import Optional

import pytest

from app.services.training_import_rows import (
    RepeatCheck,
    _Prior,
    format_hours,
)

pytestmark = pytest.mark.unit

DAY = date(2019, 5, 1)
KEY = ("user-1", DAY)


def _scan(
    priors: list[_Prior], course_id: Optional[str], course_name: str, hours: float
) -> tuple[Optional[str], Optional[str]]:
    """The stored-record half of ``check`` as a scan in load order.

    A duplicate outranks a difference found before it, as a repeat within the
    file already does: a review can be overridden, a repeat cannot.
    """
    name = course_name.strip().lower()
    review: Optional[str] = None
    for prior in priors:
        if course_id and prior.course_id:
            matches = prior.course_id == course_id
        else:
            matches = prior.course_name == name
        if not matches:
            if course_id and prior.course_id and prior.course_name == name:
                review = review or (
                    f"Already recorded for {DAY.isoformat()} under another "
                    f"course with the same name "
                    f"({format_hours(prior.hours)} hours)"
                )
            continue
        if round(prior.hours, 2) == round(hours, 2):
            return (
                f"Already recorded for {DAY.isoformat()} "
                f"({format_hours(prior.hours)} hours)"
            ), None
        review = review or (
            f"Already recorded for {DAY.isoformat()} with "
            f"{format_hours(prior.hours)} hours; this row has "
            f"{format_hours(hours)}"
        )
    return None, review


def test_the_index_answers_as_a_scan_of_the_records_would():
    rng = random.Random(20261215)
    ids = [None, "course-a", "course-b", "course-c"]
    names = ["pump ops", "hazmat"]
    hours = [1.0, 2.0, 2.004, 3.0]
    for _ in range(3000):
        priors = [
            _Prior(rng.choice(ids), rng.choice(names), rng.choice(hours))
            for _ in range(rng.randint(0, 6))
        ]
        course_id = rng.choice(ids)
        course_name = rng.choice(["Pump Ops", " hazmat "])
        row_hours = rng.choice(hours)
        assert RepeatCheck({KEY: list(priors)}).check(
            1, "user-1", DAY, course_id, course_name, row_hours
        ) == _scan(priors, course_id, course_name, row_hours), priors


def test_many_stored_records_for_one_day_are_not_scanned_per_row():
    count = 6000
    priors = [_Prior(f"course-{i}", f"course {i}", 1.0) for i in range(count)]
    repeats = RepeatCheck({KEY: priors})
    started = time.perf_counter()
    for i in range(count):
        repeats.check(i + 1, "user-1", DAY, f"other-{i}", f"other {i}", 2.0)
    # A scan is count squared comparisons, which took over ten seconds here.
    assert time.perf_counter() - started < 2
