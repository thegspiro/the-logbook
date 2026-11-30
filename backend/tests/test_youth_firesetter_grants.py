"""Who sees juvenile firesetter cases (owner decisions, 2026-11-29).

A new permission, held by a new seeded Youth Firesetter Interventionist office
and by the Chief, and by nobody else unless a department grants it. The
registry carries it for departments onboarded from now on; migration
7e4b1c9d2a63 carries it to departments already running (pitfall #23).
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa

from app.core.permissions import DEFAULT_POSITIONS, OPERATIONAL_RANKS

pytestmark = pytest.mark.unit

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261129_1500_7e4b1c9d2a63_youth_firesetter_cases.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("youth_firesetter", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestRegistry:
    def test_only_the_interventionist_and_the_chief_hold_it(self):
        holders = {
            slug
            for slug, definition in DEFAULT_POSITIONS.items()
            if "youth_firesetter.manage" in definition["permissions"]
        }
        assert holders == {"youth_firesetter_interventionist", "fire_chief"}
        ranks = {
            slug
            for slug, rank in OPERATIONAL_RANKS.items()
            if "youth_firesetter.manage" in rank["default_permissions"]
        }
        assert ranks == {"fire_chief"}

    def test_the_interventionist_carries_the_baseline_as_its_own_copy(self):
        position = DEFAULT_POSITIONS["youth_firesetter_interventionist"]
        baseline = DEFAULT_POSITIONS["member"]["permissions"]
        assert position["permissions"] is not baseline
        assert position["permissions"] == [*baseline, "youth_firesetter.manage"]
        assert position["kind"] == "office"

    def test_the_migrations_frozen_baseline_matches_the_registry(self):
        assert _migration()._BASELINE_PERMISSIONS == list(
            DEFAULT_POSITIONS["member"]["permissions"]
        )


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    with database.begin() as connection:
        connection.execute(sa.text("CREATE TABLE organizations (id TEXT PRIMARY KEY)"))
        connection.execute(
            sa.text(
                "CREATE TABLE positions (id TEXT PRIMARY KEY, organization_id TEXT, "
                "name TEXT, slug TEXT, description TEXT, permissions TEXT, "
                "is_system BOOLEAN, priority INTEGER, kind TEXT)"
            )
        )
        connection.execute(
            sa.text("CREATE TABLE user_positions (user_id TEXT, position_id TEXT)")
        )
    try:
        yield database
    finally:
        database.dispose()


def _rows(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(sa.text(sql), params).fetchall()


def _seed(engine, module):
    with engine.begin() as connection:
        module._seed_position(connection)


class TestMigration:
    def test_every_department_gets_the_position_once(self, engine, monkeypatch):
        module = _migration()
        with engine.begin() as connection:
            connection.execute(sa.text("INSERT INTO organizations VALUES ('a'), ('b')"))
        monkeypatch.setattr(module, "_has_table", lambda table: True)

        _seed(engine, module)
        _seed(engine, module)

        rows = _rows(
            engine,
            "SELECT organization_id, permissions, kind FROM positions WHERE slug = :s",
            s="youth_firesetter_interventionist",
        )
        assert sorted(r.organization_id for r in rows) == ["a", "b"]
        for row in rows:
            assert row.kind == "office"
            assert json.loads(row.permissions)[-1] == "youth_firesetter.manage"

    def test_the_chief_is_granted_once_and_the_downgrade_revokes(self, engine):
        module = _migration()
        with engine.begin() as connection:
            for pid, slug, system in (
                ("c", "fire_chief", True),
                ("own", "fire_chief", False),
                ("cap", "captain", True),
            ):
                connection.execute(
                    sa.text(
                        "INSERT INTO positions (id, slug, permissions, is_system) "
                        "VALUES (:id, :slug, '[\"events.view\"]', :sys)"
                    ),
                    {"id": pid, "slug": slug, "sys": system},
                )
            module._rewrite(connection, module._grant, system_only=True)
            module._rewrite(connection, module._grant, system_only=True)

        perms = {
            r.id: json.loads(r.permissions)
            for r in _rows(engine, "SELECT id, permissions FROM positions")
        }
        assert perms["c"] == ["events.view", "youth_firesetter.manage"]
        assert perms["own"] == ["events.view"]
        assert perms["cap"] == ["events.view"]

        with engine.begin() as connection:
            module._rewrite(connection, module._revoke, system_only=False)
        assert json.loads(
            _rows(engine, "SELECT permissions FROM positions WHERE id = 'c'")[0][0]
        ) == ["events.view"]
