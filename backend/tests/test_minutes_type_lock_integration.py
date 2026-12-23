"""The meeting type is settled by the first approval (MM7-8).

Executive minutes could be reopened, retyped as a business meeting and approved
again, which published them to the members they were closed to.
"""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from tests.minutes_support import _approve, _client, _create, _World, build_world

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def world(db_session: AsyncSession) -> _World:
    return await build_world(db_session)


async def _retype(world: _World, minutes_id: str, **changes):
    async with _client(world.db, world.secretary) as c:
        return await c.put(f"/minutes/{minutes_id}", json=changes)


async def test_the_type_can_change_before_any_approval(world):
    minutes = await _create(world)

    resp = await _retype(world, minutes["id"], meeting_type="special")

    assert resp.status_code == 200, resp.text
    assert resp.json()["meeting_type"] == "special"


async def test_a_reopened_record_keeps_the_type_it_was_approved_with(world):
    minutes = await _create(world, meeting_type="executive")
    await _approve(world, minutes["id"])
    async with _client(world.db, world.approver) as c:
        reopened = await c.post(
            f"/minutes/{minutes['id']}/reopen", json={"reason": "A name is wrong"}
        )
    assert reopened.status_code == 200, reopened.text

    refused = await _retype(world, minutes["id"], meeting_type="business")
    corrected = await _retype(
        world, minutes["id"], meeting_type="executive", title="Closed session"
    )

    assert refused.status_code == 400
    assert "meeting type cannot be changed" in refused.json()["detail"]
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["title"] == "Closed session"
