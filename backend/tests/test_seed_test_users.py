"""The development seed gives each position the permissions onboarding does.

It created every position with an empty list, so on a new database the seeded
Chief and IT Manager signed in to an app in which they could do nothing.
"""

import importlib.util
import json
from pathlib import Path

import pytest
from sqlalchemy import text

from app.core.permissions import DEFAULT_POSITIONS
from app.core.utils import generate_uuid

pytestmark = pytest.mark.integration

_SCRIPT = Path(__file__).parents[1] / "scripts" / "seed_test_users.py"


async def test_new_positions_carry_their_default_permissions(db_session):
    spec = importlib.util.spec_from_file_location("seed_test_users", _SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    seed = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(seed)
    org_id = generate_uuid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, slug, organization_type, active) "
            "VALUES (:id, 'Seed Test', :id, 'fire_department', 1)"
        ),
        {"id": org_id},
    )

    created = await seed.get_or_create_positions(db_session, org_id)

    rows = await db_session.execute(
        text("SELECT slug, permissions FROM positions WHERE organization_id = :id"),
        {"id": org_id},
    )
    stored = {slug: json.loads(value) for slug, value in rows.all()}
    assert stored["it_manager"] == DEFAULT_POSITIONS["it_manager"]["permissions"]
    wanted = {slug for user in seed.TEST_USERS for slug in user[-1]}
    assert wanted <= set(created)
