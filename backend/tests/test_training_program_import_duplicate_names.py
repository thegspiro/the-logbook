"""Importing a program resolves a requirement name the department has twice.

App review B18 pass 7: a program import matches each requirement to the
department's own by name and source with ``scalar_one_or_none()``. Requirement
names are not unique, so two department requirements named "Annual SCBA Fit
Test" raised ``MultipleResultsFound``, which the import route does not catch:
the preview and the import both answered a bare 500. The match now prefers an
active requirement, then the oldest.
"""

import uuid

import pytest

from app.models.training import (
    RequirementFrequency,
    RequirementSource,
    RequirementType,
    TrainingRequirement,
)
from app.services.training_program_service import TrainingProgramService

pytestmark = pytest.mark.integration


async def test_a_name_held_twice_resolves_to_the_active_one(
    db_session, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    name = f"Annual SCBA Fit Test {uuid.uuid4().hex[:6]}"
    retired = TrainingRequirement(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        name=name,
        requirement_type=RequirementType.HOURS,
        source=RequirementSource.DEPARTMENT,
        frequency=RequirementFrequency.ANNUAL,
        active=False,
    )
    current = TrainingRequirement(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        name=name,
        requirement_type=RequirementType.HOURS,
        source=RequirementSource.DEPARTMENT,
        frequency=RequirementFrequency.ANNUAL,
        active=True,
    )
    db_session.add_all([retired, current])
    await db_session.flush()

    requirement_id, created = await TrainingProgramService(
        db_session
    )._resolve_or_create_requirement(
        {"name": name, "source": "department"}, org_id, admin_id
    )

    assert (requirement_id, created) == (current.id, False)
