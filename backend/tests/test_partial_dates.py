"""A span of History's partial dates runs backwards only when no reading of
its dates fits: "closed in 1972" can follow "opened 15 June 1972"."""

from datetime import date

import pytest
from pydantic import ValidationError

from app.models.history import DatePrecision
from app.schemas.history import (
    DesignationWrite,
    HeldTitleWrite,
    ServicePeriodWrite,
    StationNameWrite,
)
from app.services.history_service import _held_title_values
from app.utils.partial_dates import ends_before_it_starts

pytestmark = pytest.mark.unit

DAY = DatePrecision.DAY
MONTH = DatePrecision.MONTH
YEAR = DatePrecision.YEAR


class TestTheRule:
    @pytest.mark.parametrize(
        ("start", "start_precision", "end", "end_precision"),
        [
            (date(1972, 6, 15), DAY, date(1972, 1, 1), YEAR),
            (date(1972, 6, 15), DAY, date(1972, 6, 1), MONTH),
            (date(1972, 6, 1), MONTH, date(1972, 1, 1), YEAR),
            (date(1972, 1, 1), YEAR, date(1972, 3, 1), DAY),
            (date(1972, 2, 1), MONTH, date(1972, 2, 1), MONTH),
        ],
    )
    def test_an_end_that_could_follow_the_start_is_allowed(
        self, start, start_precision, end, end_precision
    ):
        assert not ends_before_it_starts(start, start_precision, end, end_precision)

    @pytest.mark.parametrize(
        ("start", "start_precision", "end", "end_precision"),
        [
            (date(1972, 6, 15), DAY, date(1971, 1, 1), YEAR),
            (date(1972, 6, 15), DAY, date(1972, 5, 1), MONTH),
            (date(1972, 6, 15), DAY, date(1972, 6, 14), DAY),
            (date(1972, 1, 1), YEAR, date(1971, 12, 1), MONTH),
        ],
    )
    def test_an_end_that_cannot_follow_the_start_is_refused(
        self, start, start_precision, end, end_precision
    ):
        assert ends_before_it_starts(start, start_precision, end, end_precision)

    def test_february_of_a_leap_year_ends_on_the_29th(self):
        assert not ends_before_it_starts(
            date(2024, 2, 29), DAY, date(2024, 2, 1), MONTH
        )

    def test_a_missing_date_or_precision(self):
        assert not ends_before_it_starts(None, YEAR, date(1972, 1, 1), YEAR)
        assert not ends_before_it_starts(date(1972, 1, 1), YEAR, None, YEAR)
        # A precision left unset reads as a year, as the columns default.
        assert not ends_before_it_starts(date(1972, 6, 15), DAY, date(1972, 1, 1), None)


class TestTheWriteSchemas:
    def test_a_period_may_end_in_the_year_it_started(self):
        same_year = {
            "start_date": date(1972, 6, 15),
            "start_precision": DAY,
            "end_date": date(1972, 1, 1),
            "end_precision": YEAR,
        }
        StationNameWrite(name="Hose House", **same_year)
        DesignationWrite(designation="Engine 1", **same_year)
        ServicePeriodWrite(**same_year)
        HeldTitleWrite(
            title_id="t1",
            held_from_date=date(1972, 6, 15),
            held_from_precision=DAY,
            held_to_date=date(1972, 1, 1),
            held_to_precision=YEAR,
        )

    def test_a_period_that_ends_first_is_still_refused(self):
        backwards = {
            "start_date": date(1972, 6, 15),
            "start_precision": DAY,
            "end_date": date(1971, 1, 1),
            "end_precision": YEAR,
        }
        with pytest.raises(ValidationError, match="cannot end before it starts"):
            StationNameWrite(name="Hose House", **backwards)
        with pytest.raises(ValidationError, match="cannot end before it starts"):
            ServicePeriodWrite(**backwards)
        with pytest.raises(ValidationError, match="before it was first held"):
            HeldTitleWrite(
                title_id="t1",
                held_from_date=date(1972, 6, 15),
                held_from_precision=DAY,
                held_to_date=date(1971, 1, 1),
                held_to_precision=YEAR,
            )


class TestTheServiceSave:
    """The service-period save settles a held title's dates itself, after the
    schema has accepted them, so it must apply the same rule."""

    def test_a_title_ending_some_day_that_year_is_kept(self):
        held = _held_title_values(
            {
                "held_from_date": date(1972, 6, 15),
                "held_from_precision": "day",
                "held_to_date": date(1972, 1, 1),
                "held_to_precision": "year",
            }
        )
        assert (held["held_from_date"], held["held_to_date"]) == (
            date(1972, 6, 15),
            date(1972, 1, 1),
        )

    def test_a_title_ending_a_year_before_is_refused(self):
        with pytest.raises(ValueError, match="cannot end before"):
            _held_title_values(
                {
                    "held_from_date": date(1972, 6, 15),
                    "held_from_precision": "day",
                    "held_to_date": date(1971, 1, 1),
                    "held_to_precision": "year",
                }
            )
