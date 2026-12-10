"""A requirement's escalation limit: days out of compliance before the chief's
monthly email names a member.

Blank never escalates; 0 escalates at the next month-end; at most a year. An
edit that clears the field must store NULL, not keep the old limit (pitfall #1).
"""

import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import select, text

from app.api.v1.endpoints.training import create_requirement, update_requirement
from app.models.training import TrainingRequirement
from app.schemas.training import TrainingRequirementCreate, TrainingRequirementUpdate


@pytest.mark.unit
class TestTheLimitSchema:
    @pytest.mark.parametrize("days", [0, 30, 365])
    def test_accepts_zero_to_a_year(self, days):
        assert (
            TrainingRequirementUpdate(escalate_after_days=days).escalate_after_days
            == days
        )

    @pytest.mark.parametrize("days", [-1, 366])
    def test_refuses_outside_zero_to_a_year(self, days):
        with pytest.raises(ValidationError):
            TrainingRequirementUpdate(escalate_after_days=days)

    def test_an_explicit_null_survives_the_dump(self):
        update = TrainingRequirementUpdate(escalate_after_days=None)
        assert update.model_dump(exclude_unset=True) == {"escalate_after_days": None}

    def test_create_defaults_to_never(self):
        create = TrainingRequirementCreate(
            name="CPR", requirement_type="hours", required_hours=4, frequency="annual"
        )
        assert create.escalate_after_days is None


async def _officer(db):
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Escalation FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"esc-{org_id[:8]}"},
    )
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Pat', 'Kim', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"esc-{user_id[:8]}",
            "em": f"esc-{user_id[:8]}@test.com",
        },
    )
    await db.flush()
    return SimpleNamespace(id=user_id, organization_id=org_id, username="officer")


async def _stored(db, requirement_id):
    return (
        await db.execute(
            select(TrainingRequirement.escalate_after_days).where(
                TrainingRequirement.id == str(requirement_id)
            )
        )
    ).scalar_one()


@pytest.mark.integration
class TestTheLimitIsStored:
    async def test_set_then_cleared(self, db_session):
        officer = await _officer(db_session)
        created = await create_requirement(
            TrainingRequirementCreate(
                name="Annual hours",
                requirement_type="hours",
                required_hours=48,
                frequency="annual",
                escalate_after_days=45,
            ),
            db_session,
            officer,
        )
        assert created.escalate_after_days == 45

        await update_requirement(
            created.id,
            TrainingRequirementUpdate(escalate_after_days=30),
            db_session,
            officer,
        )
        assert await _stored(db_session, created.id) == 30

        cleared = await update_requirement(
            created.id,
            TrainingRequirementUpdate(escalate_after_days=None),
            db_session,
            officer,
        )
        assert cleared.escalate_after_days is None
        assert await _stored(db_session, created.id) is None
