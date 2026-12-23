"""The positions a screening requirement is limited to are real positions.

They used to be typed text, stored as typed. A misspelled one matched nobody,
so members who owed the screening were never asked for it, and nothing said so
(owner request, 2026-12-22). They are now chosen from the department's list,
refused when no position answers to them, and stored by slug, which a rename
does not change.
"""

import json
import uuid
from datetime import datetime, timezone

import pytest
from fastapi.exceptions import RequestValidationError
from sqlalchemy import text

from app.api.v1.endpoints import medical_screening as ep
from app.models.user import Position, user_positions
from app.schemas.medical_screening import (
    ScreeningRequirementCreate,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import (
    MedicalScreeningService,
    PositionScopeError,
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
        {"id": org_id, "slug": f"sp-{org_id[:8]}", "settings": json.dumps({})},
    )
    return org_id


async def _position(db, org_id, name, slug) -> Position:
    position = Position(
        id=_uid(),
        organization_id=org_id,
        name=name,
        slug=slug,
        permissions=[],
        created_at=datetime.now(timezone.utc),
    )
    db.add(position)
    await db.flush()
    return position


async def _member(db, org_id, position) -> str:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, email, "
            "first_name, last_name, status) "
            "VALUES (:id, :org, :u, :e, 'Ann', 'Lee', 'active')"
        ),
        {"id": user_id, "org": org_id, "u": user_id[:20], "e": f"{user_id}@x.org"},
    )
    await db.execute(
        user_positions.insert().values(user_id=user_id, position_id=position.id)
    )
    return user_id


def _caller(org_id):
    return type(
        "Caller", (), {"id": _uid(), "organization_id": org_id, "username": "u"}
    )()


def _create(roles) -> ScreeningRequirementCreate:
    return ScreeningRequirementCreate(
        name="Annual physical", screening_type="physical_exam", applies_to_roles=roles
    )


class TestSaving:
    async def test_positions_are_stored_by_slug_once_each(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Firefighter", "firefighter")
        await _position(db_session, org, "Safety Officer", "safety_officer")
        service = MedicalScreeningService(db_session)

        requirement = await service.create_requirement(
            org, _create(["safety_officer", "Firefighter", " SAFETY officer ", ""])
        )

        assert requirement.applies_to_roles == ["safety_officer", "firefighter"]

    async def test_a_misspelled_position_is_refused(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Firefighter", "firefighter")

        with pytest.raises(PositionScopeError, match="No position named 'Firefigter'"):
            await MedicalScreeningService(db_session).create_requirement(
                org, _create(["Firefighter", "Firefigter"])
            )

    async def test_another_departments_position_is_refused(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        await _position(db_session, other, "Diver", "diver")

        with pytest.raises(PositionScopeError):
            await MedicalScreeningService(db_session).create_requirement(
                org, _create(["diver"])
            )

    async def test_a_name_two_positions_share_is_refused(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Medic", "medic_a")
        await _position(db_session, org, "Medic", "medic_b")
        service = MedicalScreeningService(db_session)

        with pytest.raises(PositionScopeError, match="More than one position"):
            await service.create_requirement(org, _create(["Medic"]))
        requirement = await service.create_requirement(org, _create(["medic_b"]))
        assert requirement.applies_to_roles == ["medic_b"]

    async def test_an_edit_replaces_clears_or_leaves_the_list(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Firefighter", "firefighter")
        await _position(db_session, org, "EMT", "emt")
        service = MedicalScreeningService(db_session)
        requirement = await service.create_requirement(org, _create(["emt"]))

        async def edit(**fields):
            await service.update_requirement(
                requirement.id, org, ScreeningRequirementUpdate(**fields)
            )
            return requirement.applies_to_roles

        assert await edit(name="Yearly physical") == ["emt"]
        assert await edit(applies_to_roles=["Firefighter"]) == ["firefighter"]
        with pytest.raises(PositionScopeError):
            await edit(applies_to_roles=["Nobody"])
        assert requirement.applies_to_roles == ["firefighter"]
        assert await edit(applies_to_roles=None) is None

    async def test_the_endpoints_flag_the_field(self, db_session):
        org = await _org(db_session)
        caller = _caller(org)
        created = await ep.create_requirement(
            data=_create(None), db=db_session, current_user=caller
        )

        for call in (
            ep.create_requirement(
                data=_create(["Nobody"]), db=db_session, current_user=caller
            ),
            ep.update_requirement(
                requirement_id=created.id,
                data=ScreeningRequirementUpdate(applies_to_roles=["Nobody"]),
                db=db_session,
                current_user=caller,
            ),
        ):
            with pytest.raises(RequestValidationError) as exc:
                await call
            (error,) = exc.value.errors()
            assert error["loc"] == ("body", "applies_to_roles")
            assert "No position named 'Nobody'" in error["msg"]


class TestAfterTheSave:
    async def test_renaming_a_position_does_not_drop_its_members(self, db_session):
        org = await _org(db_session)
        position = await _position(db_session, org, "Paramedic", "medic")
        member = await _member(db_session, org, position)
        service = MedicalScreeningService(db_session)
        requirement = await service.create_requirement(org, _create(["Paramedic"]))

        position.name = "ALS Provider"
        await db_session.flush()

        applicable = await service.applicable_requirements(org, member)
        assert [r.id for r in applicable] == [requirement.id]
        (shown,) = await service.present_requirements(org, [requirement])
        assert [p.model_dump() for p in shown.applies_to_positions] == [
            {"slug": "medic", "name": "ALS Provider", "removed": False}
        ]

    async def test_a_position_that_is_gone_is_flagged(self, db_session):
        org = await _org(db_session)
        position = await _position(db_session, org, "Diver", "diver")
        service = MedicalScreeningService(db_session)
        requirement = await service.create_requirement(org, _create(["diver"]))

        await db_session.delete(position)
        await db_session.flush()

        (shown,) = await service.present_requirements(org, [requirement])
        assert [p.model_dump() for p in shown.applies_to_positions] == [
            {"slug": "diver", "name": "diver", "removed": True}
        ]

    async def test_a_name_stored_as_typed_is_shown_as_its_position(self, db_session):
        org = await _org(db_session)
        await _position(db_session, org, "Safety Officer", "safety_officer")
        service = MedicalScreeningService(db_session)
        requirement = await service.create_requirement(org, _create(None))
        requirement.applies_to_roles = ["safety OFFICER", "Saftey"]
        await db_session.flush()
        await db_session.refresh(requirement)

        (shown,) = await service.present_requirements(org, [requirement])
        assert [(p.slug, p.removed) for p in shown.applies_to_positions] == [
            ("safety_officer", False),
            ("Saftey", True),
        ]


async def test_the_list_is_this_departments_positions_by_name(db_session):
    org, other = await _org(db_session), await _org(db_session)
    emt = await _position(db_session, org, "EMT", "emt")
    chief = await _position(db_session, org, "Chief", "chief")
    await _position(db_session, other, "Diver", "diver")

    listed = await ep.list_positions(db=db_session, current_user=_caller(org))

    assert [p.model_dump() for p in listed] == [
        {"id": chief.id, "name": "Chief", "slug": "chief"},
        {"id": emt.id, "name": "EMT", "slug": "emt"},
    ]
