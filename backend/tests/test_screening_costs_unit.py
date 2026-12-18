"""Screening prices: the stored JSON shape and the request schema (2026-12-17).

Owner decisions of 2026-12-16 and 2026-12-17: a requirement has a standard
price, prices for particular positions, and a billing cadence. These tests
need no database.
"""

from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.schemas.medical_screening import (
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
)
from app.services.screening_costs import (
    PositionCost,
    position_costs_for_storage,
    stored_position_costs,
)

pytestmark = pytest.mark.unit


class TestStoredShape:
    def test_storage_writes_two_place_decimal_strings(self):
        stored = position_costs_for_storage(
            [
                PositionCost(" Interior Firefighter ", Decimal("125.1"), "p-1"),
                PositionCost("EMS", Decimal("80"), "p-2"),
            ]
        )

        assert stored == [
            {
                "position_id": "p-1",
                "position": "Interior Firefighter",
                "cost": "125.10",
            },
            {"position_id": "p-2", "position": "EMS", "cost": "80.00"},
        ]

    def test_no_prices_store_as_null(self):
        assert position_costs_for_storage([]) is None

    def test_reading_round_trips_the_stored_shape(self):
        stored = position_costs_for_storage([PositionCost("EMS", Decimal("80"), "p-2")])

        assert stored_position_costs(stored) == [
            PositionCost("EMS", Decimal("80.00"), "p-2")
        ]

    def test_an_entry_without_a_usable_id_reads_with_none(self):
        raw = [
            {"position": "EMS", "cost": "1"},
            {"position_id": 7, "position": "Driver", "cost": "2"},
        ]

        assert [p.position_id for p in stored_position_costs(raw)] == [None, None]

    @pytest.mark.parametrize(
        "raw",
        [
            None,
            "EMS",
            {"position": "EMS", "cost": "1"},
            [["EMS", "1"]],
            [{"position": "", "cost": "1"}],
            [{"position": "EMS", "cost": True}],
            [{"position": "EMS", "cost": "-1"}],
            [{"position": "EMS", "cost": "NaN"}],
            [{"position": "EMS", "cost": "lots"}],
            [{"position": 7, "cost": "1"}],
        ],
    )
    def test_a_malformed_value_reads_as_no_prices(self, raw):
        assert stored_position_costs(raw) == []

    def test_one_bad_entry_does_not_hide_the_good_ones(self):
        raw = [{"position": "EMS", "cost": "x"}, {"position": "Driver", "cost": 90}]

        assert stored_position_costs(raw) == [PositionCost("Driver", Decimal("90.00"))]


class TestRequestSchema:
    def test_a_new_requirement_is_billed_per_visit_and_unpriced(self):
        data = ScreeningRequirementCreate(
            name="Physical", screening_type="physical_exam"
        )

        assert data.billing_cadence == "per_visit"
        assert data.standard_cost is None
        assert data.position_costs is None

    def test_the_cadence_is_normalized(self):
        data = ScreeningRequirementCreate(
            name="Physical", screening_type="physical_exam", billing_cadence="Monthly"
        )

        assert data.billing_cadence == "monthly"

    def test_an_unknown_cadence_is_refused(self):
        with pytest.raises(ValidationError):
            ScreeningRequirementCreate(
                name="Physical",
                screening_type="physical_exam",
                billing_cadence="yearly",
            )
        with pytest.raises(ValidationError):
            ScreeningRequirementUpdate(billing_cadence="yearly")

    @pytest.mark.parametrize("cost", ["-1", "1.005", "100000000"])
    def test_a_cost_out_of_range_or_with_fractions_of_a_cent_is_refused(self, cost):
        with pytest.raises(ValidationError):
            ScreeningRequirementCreate(
                name="Physical", screening_type="physical_exam", standard_cost=cost
            )
        with pytest.raises(ValidationError):
            ScreeningRequirementUpdate(
                position_costs=[{"position": "EMS", "cost": cost}]
            )

    def test_a_blank_position_is_refused(self):
        with pytest.raises(ValidationError):
            ScreeningRequirementUpdate(position_costs=[{"position": "  ", "cost": "1"}])

    def test_the_update_tells_a_cleared_price_from_an_untouched_one(self):
        cleared = ScreeningRequirementUpdate(standard_cost=None, position_costs=None)

        assert cleared.model_dump(exclude_unset=True) == {
            "standard_cost": None,
            "position_costs": None,
        }
        assert ScreeningRequirementUpdate().model_dump(exclude_unset=True) == {}


class TestResponse:
    def _response(self, position_costs):
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)
        return ScreeningRequirementResponse(
            id="r",
            organization_id="o",
            name="Physical",
            screening_type="physical_exam",
            billing_cadence="quarterly",
            standard_cost=Decimal("150.00"),
            position_costs=position_costs,
            created_at=now,
            updated_at=now,
        )

    def test_reports_the_stored_prices(self):
        response = self._response(
            [{"position_id": "p-2", "position": "EMS", "cost": "80.00"}]
        )

        assert response.model_dump(mode="json")["position_costs"] == [
            {
                "position_id": "p-2",
                "position": "EMS",
                "cost": "80.00",
                "position_removed": False,
            }
        ]
        assert response.model_dump(mode="json")["standard_cost"] == "150.00"
        assert response.billing_cadence == "quarterly"

    def test_a_malformed_stored_value_reads_as_no_prices(self):
        assert self._response({"EMS": 80}).position_costs == []
        assert self._response(None).position_costs == []
