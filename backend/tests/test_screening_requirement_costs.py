"""Screening prices saved on a requirement (owner decisions 2026-12-16/17).

A requirement carries a standard price, prices for particular positions and a
billing cadence. A position price must name a position the department has,
once, so a typo cannot quietly leave a member on the standard price.
"""

import json
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from fastapi.exceptions import RequestValidationError
from sqlalchemy import text

from app.api.v1.endpoints import medical_screening as ep
from app.models.medical_screening import ScreeningBillingCadence
from app.models.user import Position
from app.schemas.medical_screening import (
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import (
    MedicalScreeningService,
    PositionCostError,
)

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"sc-{org_id[:8]}", "settings": json.dumps({})},
    )
    return org_id


async def _position(db, org_id, name, slug) -> str:
    position_id = _uid()
    db.add(
        Position(
            id=position_id,
            organization_id=org_id,
            name=name,
            slug=slug,
            permissions=[],
            created_at=datetime.now(timezone.utc),
        )
    )
    await db.flush()
    return position_id


def _caller(org_id):
    return type(
        "Caller", (), {"id": _uid(), "organization_id": org_id, "username": "u"}
    )()


def _create(**fields) -> ScreeningRequirementCreate:
    return ScreeningRequirementCreate(
        name="Annual physical", screening_type="physical_exam", **fields
    )


class TestSavingPrices:
    async def test_create_stores_the_prices_and_cadence(self, db_session):
        org = await _org(db_session)
        ff = await _position(db_session, org, "Interior Firefighter", "interior_ff")

        requirement = await MedicalScreeningService(db_session).create_requirement(
            org,
            _create(
                standard_cost="150",
                billing_cadence="quarterly",
                position_costs=[{"position": "interior ff", "cost": "425.5"}],
            ),
        )

        assert requirement.standard_cost == Decimal("150.00")
        assert requirement.billing_cadence == ScreeningBillingCadence.QUARTERLY
        # Stored against the position, under its own name, not the typed text.
        stored = {
            "position_id": ff,
            "position": "Interior Firefighter",
            "cost": "425.50",
        }
        assert requirement.position_costs == [stored]
        response = ScreeningRequirementResponse.model_validate(requirement)
        assert response.model_dump(mode="json")["position_costs"] == [
            {**stored, "position_removed": False}
        ]

    async def test_a_plain_requirement_is_unpriced_and_billed_per_visit(
        self, db_session
    ):
        org = await _org(db_session)

        requirement = await MedicalScreeningService(db_session).create_requirement(
            org, _create()
        )

        assert requirement.standard_cost is None
        assert requirement.position_costs is None
        assert requirement.billing_cadence == ScreeningBillingCadence.PER_VISIT

    async def test_a_position_the_department_lacks_is_refused(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        await _position(db_session, other, "Interior Firefighter", "interior_ff")

        with pytest.raises(ValueError, match="No position named"):
            await MedicalScreeningService(db_session).create_requirement(
                org,
                _create(
                    position_costs=[{"position": "Interior Firefighter", "cost": 1}]
                ),
            )

    async def test_a_position_priced_twice_is_refused(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Interior Firefighter", "interior_ff")

        with pytest.raises(ValueError, match="more than once"):
            await MedicalScreeningService(db_session).create_requirement(
                org,
                _create(
                    position_costs=[
                        {"position": "Interior Firefighter", "cost": 1},
                        {"position": "interior_ff", "cost": 2},
                    ]
                ),
            )

    async def test_the_endpoint_flags_the_refused_row(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "EMS", "ems")
        caller = _caller(org)

        with pytest.raises(RequestValidationError) as exc:
            await ep.create_requirement(
                data=_create(
                    position_costs=[
                        {"position": "EMS", "cost": 1},
                        {"position": "Nobody", "cost": 1},
                    ]
                ),
                db=db_session,
                current_user=caller,
            )

        (error,) = exc.value.errors()
        assert error["loc"] == ("body", "position_costs", 1, "position")
        assert error["type"] == "value_error"
        assert "No position named 'Nobody'" in error["msg"]


class TestUpdatingPrices:
    async def _priced(self, db):
        org = await _org(db)
        self.ems = await _position(db, org, "EMS", "ems")
        self.driver = await _position(db, org, "Driver", "driver")
        service = MedicalScreeningService(db)
        requirement = await service.create_requirement(
            org,
            _create(
                standard_cost="150",
                position_costs=[{"position": "EMS", "cost": "80"}],
            ),
        )
        return org, service, requirement

    async def test_the_position_list_is_replaced_whole(self, db_session):
        org, service, requirement = await self._priced(db_session)

        updated = await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(
                position_costs=[{"position": "Driver", "cost": "95"}]
            ),
        )

        assert updated.position_costs == [
            {"position_id": self.driver, "position": "Driver", "cost": "95.00"}
        ]
        assert updated.standard_cost == Decimal("150.00")

    async def test_an_explicit_null_clears_the_prices(self, db_session):
        org, service, requirement = await self._priced(db_session)

        updated = await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(standard_cost=None, position_costs=[]),
        )

        assert updated.standard_cost is None
        assert updated.position_costs is None

    async def test_an_untouched_field_keeps_its_prices(self, db_session):
        org, service, requirement = await self._priced(db_session)

        updated = await service.update_requirement(
            requirement.id, org, ScreeningRequirementUpdate(name="Physical")
        )

        assert updated.position_costs == [
            {"position_id": self.ems, "position": "EMS", "cost": "80.00"}
        ]
        assert updated.standard_cost == Decimal("150.00")

    async def test_a_renamed_position_keeps_its_price(self, db_session):
        # The form resends the prices it was given, under the old name; the
        # id it carries is what finds the position now.
        org, service, requirement = await self._priced(db_session)
        position = await db_session.get(Position, self.ems)
        position.name = "Emergency Medical Services"
        await db_session.flush()

        updated = await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(
                description="Yearly",
                position_costs=[
                    {"position_id": self.ems, "position": "EMS", "cost": "80"}
                ],
            ),
        )

        assert updated.position_costs == [
            {
                "position_id": self.ems,
                "position": "Emergency Medical Services",
                "cost": "80.00",
            }
        ]

    async def test_a_removed_positions_price_does_not_move_to_its_namesake(
        self, db_session
    ):
        org, service, requirement = await self._priced(db_session)
        await db_session.delete(await db_session.get(Position, self.ems))
        await _position(db_session, org, "EMS", "ems_new")

        with pytest.raises(PositionCostError, match="no longer a position") as exc:
            await service.update_requirement(
                requirement.id,
                org,
                ScreeningRequirementUpdate(
                    position_costs=[
                        {"position_id": self.ems, "position": "EMS", "cost": "80"}
                    ]
                ),
            )

        assert exc.value.index == 0

    async def test_prices_are_shown_under_the_positions_current_names(self, db_session):
        org, service, requirement = await self._priced(db_session)
        await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(
                position_costs=[
                    {"position": "EMS", "cost": "80"},
                    {"position": "Driver", "cost": "95"},
                ]
            ),
        )
        (await db_session.get(Position, self.ems)).name = "Paramedic"
        await db_session.delete(await db_session.get(Position, self.driver))
        await db_session.flush()

        (shown,) = await service.present_requirements(org, [requirement])

        assert [
            (p.position_id, p.position, p.position_removed)
            for p in shown.position_costs
        ] == [(self.ems, "Paramedic", False), (self.driver, "Driver", True)]

    async def test_the_get_endpoint_names_positions_as_they_are_now(self, db_session):
        org, _service, requirement = await self._priced(db_session)
        (await db_session.get(Position, self.ems)).name = "Paramedic"
        await db_session.flush()

        shown = await ep.get_requirement(
            requirement_id=requirement.id, db=db_session, current_user=_caller(org)
        )

        assert shown.position_costs[0].position == "Paramedic"

    async def test_a_name_wins_over_a_renamed_positions_old_slug(self, db_session):
        # Driver (slug "driver") is renamed, and a new Driver is made with
        # another slug. "Driver" means the new one.
        org, service, requirement = await self._priced(db_session)
        (await db_session.get(Position, self.driver)).name = "Apparatus Operator"
        new_driver = await _position(db_session, org, "Driver", "driver_2")

        updated = await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(
                position_costs=[{"position": "Driver", "cost": "95"}]
            ),
        )

        assert updated.position_costs[0]["position_id"] == new_driver

    async def test_two_positions_answering_to_one_name_are_refused(self, db_session):
        org, service, requirement = await self._priced(db_session)
        await _position(db_session, org, "Engineer", "eng_a")
        await _position(db_session, org, "Engineer", "eng_b")

        with pytest.raises(PositionCostError, match="More than one position"):
            await service.update_requirement(
                requirement.id,
                org,
                ScreeningRequirementUpdate(
                    position_costs=[{"position": "Engineer", "cost": "95"}]
                ),
            )

    async def test_names_differing_only_by_separator_resolve_as_typed(self, db_session):
        org, service, requirement = await self._priced(db_session)
        hyphen = await _position(db_session, org, "EMT-B", "emt_b_1")
        space = await _position(db_session, org, "EMT B", "emt_b_2")

        updated = await service.update_requirement(
            requirement.id,
            org,
            ScreeningRequirementUpdate(
                position_costs=[
                    {"position": "emt-b", "cost": "1"},
                    {"position": "EMT B", "cost": "2"},
                ]
            ),
        )

        assert [p["position_id"] for p in updated.position_costs] == [hyphen, space]

    async def test_another_departments_position_id_is_not_taken(self, db_session):
        org, service, requirement = await self._priced(db_session)
        other = await _org(db_session)
        theirs = await _position(db_session, other, "Hazmat", "hazmat")

        with pytest.raises(ValueError, match="'Hazmat' is no longer a position"):
            await service.update_requirement(
                requirement.id,
                org,
                ScreeningRequirementUpdate(
                    position_costs=[
                        {"position_id": theirs, "position": "Hazmat", "cost": "1"}
                    ]
                ),
            )

    async def test_the_update_endpoint_flags_the_refused_row(self, db_session):
        org, _service, requirement = await self._priced(db_session)

        with pytest.raises(RequestValidationError) as exc:
            await ep.update_requirement(
                requirement_id=requirement.id,
                data=ScreeningRequirementUpdate(
                    position_costs=[{"position": "Nobody", "cost": "1"}]
                ),
                db=db_session,
                current_user=_caller(org),
            )

        (error,) = exc.value.errors()
        assert error["loc"] == ("body", "position_costs", 0, "position")

    async def test_a_bad_position_on_update_changes_nothing(self, db_session):
        org, service, requirement = await self._priced(db_session)

        with pytest.raises(ValueError, match="No position named"):
            await service.update_requirement(
                requirement.id,
                org,
                ScreeningRequirementUpdate(
                    standard_cost="1",
                    position_costs=[{"position": "Nobody", "cost": "1"}],
                ),
            )

        assert requirement.standard_cost == Decimal("150.00")

    async def test_a_null_cadence_is_refused(self, db_session):
        org, service, requirement = await self._priced(db_session)

        with pytest.raises(ValueError, match="cannot be cleared"):
            await service.update_requirement(
                requirement.id, org, ScreeningRequirementUpdate(billing_cadence=None)
            )
