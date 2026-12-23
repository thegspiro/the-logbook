"""A quorum result set by hand, and one taken of an empty roll (MM6-20).

The calculated result can be wrong -- a member checked in for somebody who
left, a roll never taken. An officer can now record the right one with a
reason, and approval keeps it instead of calculating over it. Approving
minutes with no roll at all records that there was nothing to count.
"""

import pytest
from sqlalchemy import select

from app.models.minute import MeetingMinutes
from app.services.quorum_service import QUORUM_NO_ROLL
from tests.minutes_support import _approve, _client, _create, _World, build_world

pytestmark = [pytest.mark.integration]

REASON = "Two members were in the room but not on the roll."


@pytest.fixture
async def world(db_session) -> _World:
    return await build_world(db_session)


async def _two_needed(w: _World, **extra) -> str:
    """Minutes needing two present, with one: the calculation says no."""
    minutes = await _create(w, **extra)
    async with _client(w.db, w.secretary) as c:
        resp = await c.patch(
            f"/minutes/{minutes['id']}/quorum-config",
            params={"quorum_type": "count", "quorum_threshold": 2},
        )
    assert resp.status_code == 200, resp.text
    return minutes["id"]


async def _override(w: _World, minutes_id: str, user=None, **body):
    async with _client(w.db, user or w.secretary) as c:
        return await c.put(
            f"/minutes/{minutes_id}/quorum-override",
            json={"quorum_met": True, "reason": REASON, **body},
        )


async def _stored(w: _World, minutes_id: str) -> MeetingMinutes:
    return (
        await w.db.execute(
            select(MeetingMinutes)
            .where(MeetingMinutes.id == minutes_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


class TestSettingItByHand:
    async def test_the_result_its_reason_and_its_author_are_kept(self, world):
        minutes_id = await _two_needed(world)
        assert (await _stored(world, minutes_id)).quorum_met is False

        resp = await _override(world, minutes_id)

        assert resp.status_code == 200, resp.text
        row = await _stored(world, minutes_id)
        assert row.quorum_met is True
        assert row.quorum_override_reason == REASON
        assert row.quorum_override_by == str(world.secretary.id)
        assert row.quorum_override_by_name == world.secretary.display_name
        assert row.quorum_override_at is not None

    async def test_calculating_again_does_not_undo_it(self, world):
        minutes_id = await _two_needed(world)
        await _override(world, minutes_id)

        async with _client(world.db, world.secretary) as c:
            resp = await c.get(f"/minutes/{minutes_id}/quorum")

        assert resp.json()["quorum_met"] is True
        assert (await _stored(world, minutes_id)).quorum_met is True

    async def test_approval_keeps_it(self, world):
        minutes_id = await _two_needed(world)
        await _override(world, minutes_id)

        approved = await _approve(world, minutes_id)

        assert approved["quorum_met"] is True
        row = await _stored(world, minutes_id)
        assert row.quorum_met is True
        assert row.quorum_override_reason == REASON

    async def test_clearing_it_returns_to_the_calculation(self, world):
        minutes_id = await _two_needed(world)
        await _override(world, minutes_id)

        async with _client(world.db, world.secretary) as c:
            resp = await c.delete(f"/minutes/{minutes_id}/quorum-override")

        assert resp.status_code == 200, resp.text
        row = await _stored(world, minutes_id)
        assert row.quorum_met is False
        assert row.quorum_override_reason is None
        assert row.quorum_override_by is None
        assert row.quorum_override_at is None


class TestWhoAndWhen:
    async def test_a_reason_is_required(self, world):
        minutes_id = await _two_needed(world)

        assert (await _override(world, minutes_id, reason="   ")).status_code == 422
        assert (await _stored(world, minutes_id)).quorum_met is False

    async def test_a_member_who_only_reads_minutes_cannot(self, world):
        minutes_id = await _two_needed(world)

        resp = await _override(world, minutes_id, user=world.member)

        assert resp.status_code == 403

    async def test_another_department_finds_nothing(self, world):
        minutes_id = await _two_needed(world)
        # The same officer's permissions, at the other department.
        outsider = world.outsider
        outsider.positions[0].permissions = ["minutes.view", "minutes.manage"]
        await world.db.flush()

        resp = await _override(world, minutes_id, user=outsider)

        assert resp.status_code == 404
        assert (await _stored(world, minutes_id)).quorum_override_by is None

    async def test_approved_minutes_are_locked(self, world):
        minutes_id = await _two_needed(world)
        await _approve(world, minutes_id)

        resp = await _override(world, minutes_id)

        assert resp.status_code == 400
        assert "Reopen" in resp.json()["detail"]


class TestNoRollTaken:
    async def test_approval_records_that_there_was_nothing_to_count(self, world):
        minutes_id = await _two_needed(world, attendees=[])

        approved = await _approve(world, minutes_id)

        row = await _stored(world, minutes_id)
        assert row.quorum_basis == QUORUM_NO_ROLL
        assert row.quorum_met is None
        assert approved["quorum_met"] is None

    async def test_an_officers_own_result_stands_without_a_roll(self, world):
        minutes_id = await _two_needed(world, attendees=[])
        await _override(world, minutes_id)

        approved = await _approve(world, minutes_id)

        assert approved["quorum_met"] is True
