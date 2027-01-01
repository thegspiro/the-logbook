"""The department's quorum figure, and one meeting's own.

The figure had a reader and no screen, so quorum was never calculated. It is
saved with the organization settings, reported on the minutes settings, and
used for every meeting that does not carry its own.
"""

from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import select

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import organizations
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import Organization, User, UserStatus
from app.schemas.organization import OrganizationSettingsUpdate
from app.utils.minutes_settings import QuorumRule, quorum_rule_in
from tests.minutes_support import MANAGE, _client, _create, _user, _World, build_world


@pytest.mark.unit
class TestReadingTheRule:
    @pytest.mark.parametrize(
        "stored",
        [
            None,
            {},
            {"quorum_config": None},
            {"quorum_config": "50%"},
            {"quorum_config": {"enabled": False, "type": "count", "threshold": 5}},
            {"quorum_config": {"enabled": "yes", "type": "count", "threshold": 5}},
            {"quorum_config": {"enabled": True, "type": "most", "threshold": 5}},
            {"quorum_config": {"enabled": True, "type": "count", "threshold": "5"}},
            {"quorum_config": {"enabled": True, "type": "count", "threshold": True}},
            {"quorum_config": {"enabled": True, "type": "percentage"}},
            {
                "quorum_config": {
                    "enabled": True,
                    "type": "percentage",
                    "threshold": 101,
                }
            },
        ],
    )
    def test_nothing_usable_means_no_quorum(self, stored):
        assert quorum_rule_in(stored) is None

    def test_a_saved_figure_is_read(self):
        stored = {
            "quorum_config": {"enabled": True, "type": "percentage", "threshold": 40}
        }
        assert quorum_rule_in(stored) == QuorumRule("percentage", 40.0)


@pytest.mark.unit
class TestSavingTheRule:
    @pytest.mark.parametrize(
        ("rule", "problem"),
        [
            ({"enabled": True}, "Choose a number"),
            ({"enabled": True, "type": "count"}, "greater than 0"),
            ({"enabled": True, "type": "count", "threshold": 0}, "greater than 0"),
            (
                {"enabled": True, "type": "percentage", "threshold": 100.5},
                "more than 100",
            ),
            (
                {"enabled": True, "type": "count", "threshold": 100_001},
                "more than 100,000",
            ),
        ],
    )
    def test_a_figure_nobody_could_use_is_refused(self, rule, problem):
        with pytest.raises(ValidationError, match=problem):
            OrganizationSettingsUpdate.model_validate({"quorum_config": rule})

    def test_turning_it_off_leaves_no_figure_behind(self):
        saved = OrganizationSettingsUpdate.model_validate(
            {"quorum_config": {"enabled": False, "type": "count", "threshold": 9}}
        )
        assert saved.model_dump(exclude_unset=True)["quorum_config"] == {
            "enabled": False,
            "type": None,
            "threshold": None,
        }


@pytest.fixture
async def world(db_session) -> _World:
    return await build_world(db_session)


@pytest.fixture
async def admin(world: _World) -> User:
    return await _user(world.db, world.org_id, "Admin", [*MANAGE, "settings.manage"])


async def _save(w: _World, admin: User, rule: dict[str, Any]):
    app = FastAPI()
    app.include_router(organizations.router, prefix="/organization")
    app.dependency_overrides[get_current_user] = lambda: admin
    app.dependency_overrides[get_db] = lambda: w.db
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as c:
        return await c.patch("/organization/settings", json={"quorum_config": rule})


async def _get(w: _World, path: str) -> dict[str, Any]:
    async with _client(w.db, w.secretary) as c:
        resp = await c.get(path)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _rule(w: _World, minutes_id: str, method: str, **params: Any):
    async with _client(w.db, w.secretary) as c:
        return await c.request(
            method, f"/minutes/{minutes_id}/quorum-config", params=params
        )


@pytest.mark.integration
class TestTheDepartmentsFigure:
    async def test_it_is_off_until_somebody_sets_it(self, world):
        settings = await _get(world, "/minutes/settings")
        assert (settings["quorum_type"], settings["quorum_threshold"]) == (None, None)

    async def test_a_saved_percentage_is_applied_to_a_meeting(self, world, admin):
        resp = await _save(
            world, admin, {"enabled": True, "type": "percentage", "threshold": 50.01}
        )
        assert resp.status_code == 200, resp.text

        settings = await _get(world, "/minutes/settings")
        assert settings["quorum_type"] == "percentage"
        assert settings["quorum_threshold"] == 50.01
        members = settings["quorum_membership"]
        # A dropped member is not somebody a meeting could need.
        world.member.status = UserStatus.DROPPED_VOLUNTARY
        await world.db.flush()
        after = await _get(world, "/minutes/settings")
        assert after["quorum_membership"] == members - 1

        minutes = await _create(world)
        await _get(world, f"/minutes/{minutes['id']}/quorum")
        shown = await _get(world, f"/minutes/{minutes['id']}")
        required = (members - 1) // 2 + 1
        assert shown["quorum_required"] == required
        assert shown["quorum_met"] is (1 >= required)
        assert shown["quorum_basis"].startswith(f"50.01% of {members - 1} active")
        assert shown["quorum_type"] is None

    async def test_turned_off_again_nothing_is_calculated(self, world, admin):
        await _save(world, admin, {"enabled": True, "type": "count", "threshold": 1})
        minutes = await _create(world)
        path = f"/minutes/{minutes['id']}"
        await _get(world, f"{path}/quorum")
        assert (await _get(world, path))["quorum_met"] is True

        await _save(world, admin, {"enabled": False})
        await _get(world, f"{path}/quorum")

        assert (await _get(world, path))["quorum_met"] is None
        org = await world.db.get(Organization, world.org_id)
        assert org.settings["quorum_config"]["enabled"] is False

    async def test_somebody_who_only_manages_minutes_cannot_change_it(self, world):
        resp = await _save(world, world.secretary, {"enabled": False})
        assert resp.status_code == 403


@pytest.mark.integration
class TestOneMeetingsFigure:
    async def test_it_can_go_back_to_the_departments(self, world, admin):
        await _save(world, admin, {"enabled": True, "type": "count", "threshold": 1})
        minutes_id = (await _create(world))["id"]
        resp = await _rule(
            world, minutes_id, "PATCH", quorum_type="count", quorum_threshold=2
        )
        assert resp.json()["quorum_met"] is False
        shown = await _get(world, f"/minutes/{minutes_id}")
        assert (shown["quorum_type"], shown["quorum_threshold"]) == ("count", 2)

        resp = await _rule(world, minutes_id, "DELETE")

        assert resp.status_code == 200, resp.text
        assert resp.json()["quorum_met"] is True
        shown = await _get(world, f"/minutes/{minutes_id}")
        assert (shown["quorum_type"], shown["quorum_threshold"]) == (None, None)
        assert shown["quorum_required"] == 1
        logged = (
            await world.db.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "minutes_quorum_config_changed"
                )
            )
        ).all()
        assert logged[-1].event_data["old_quorum_threshold"] == 2
        assert logged[-1].event_data["new_quorum_type"] is None

    @pytest.mark.parametrize(
        "status", [MinutesStatus.SUBMITTED, MinutesStatus.APPROVED]
    )
    async def test_locked_minutes_keep_theirs(self, world, status):
        minutes_id = (await _create(world))["id"]
        await _rule(world, minutes_id, "PATCH", quorum_type="count", quorum_threshold=2)
        row = await world.db.get(MeetingMinutes, minutes_id)
        row.status = status
        await world.db.flush()

        resp = await _rule(world, minutes_id, "DELETE")

        assert resp.status_code == 400
        await world.db.refresh(row)
        assert row.quorum_threshold == 2

    async def test_another_departments_meeting_is_not_found(self, world):
        minutes_id = (await _create(world))["id"]
        async with _client(world.db, world.outsider) as c:
            resp = await c.delete(f"/minutes/{minutes_id}/quorum-config")
        assert resp.status_code == 404
