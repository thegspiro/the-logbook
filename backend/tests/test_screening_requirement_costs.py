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
from fastapi import HTTPException
from sqlalchemy import text

from app.api.v1.endpoints import medical_screening as ep
from app.models.medical_screening import ScreeningBillingCadence
from app.models.user import Position
from app.schemas.medical_screening import (
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import MedicalScreeningService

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


async def _position(db, org_id, name, slug) -> None:
    db.add(
        Position(
            id=_uid(),
            organization_id=org_id,
            name=name,
            slug=slug,
            permissions=[],
            created_at=datetime.now(timezone.utc),
        )
    )
    await db.flush()


def _create(**fields) -> ScreeningRequirementCreate:
    return ScreeningRequirementCreate(
        name="Annual physical", screening_type="physical_exam", **fields
    )


class TestSavingPrices:
    async def test_create_stores_the_prices_and_cadence(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Interior Firefighter", "interior_ff")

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
        assert requirement.position_costs == [
            {"position": "interior ff", "cost": "425.50"}
        ]
        response = ScreeningRequirementResponse.model_validate(requirement)
        assert response.model_dump(mode="json")["position_costs"] == [
            {"position": "interior ff", "cost": "425.50"}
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

    async def test_the_endpoint_answers_a_bad_position_with_400(self, db_session):
        org = await _org(db_session)
        caller = type(
            "Caller", (), {"id": _uid(), "organization_id": org, "username": "u"}
        )()

        with pytest.raises(HTTPException) as exc:
            await ep.create_requirement(
                data=_create(position_costs=[{"position": "Nobody", "cost": 1}]),
                db=db_session,
                current_user=caller,
            )

        assert exc.value.status_code == 400
        assert "No position named" in exc.value.detail


class TestUpdatingPrices:
    async def _priced(self, db):
        org = await _org(db)
        await _position(db, org, "EMS", "ems")
        await _position(db, org, "Driver", "driver")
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

        assert updated.position_costs == [{"position": "Driver", "cost": "95.00"}]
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

        assert updated.position_costs == [{"position": "EMS", "cost": "80.00"}]
        assert updated.standard_cost == Decimal("150.00")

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
