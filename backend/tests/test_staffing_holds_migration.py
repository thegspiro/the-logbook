"""``a5d17c3e9f42`` adds the holds table and the grant, with positions present.

Run for real against MySQL/MariaDB on uniquely named scratch tables, because
DDL cannot ride in a rolled-back transaction and what matters is what happens
to the positions already stored (CLAUDE.md pitfalls #23 and #35).
"""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.core.permissions import DEFAULT_POSITIONS
from app.models.staffing_hold import StaffingHold

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
GRANT = "members.confirm_clearance"
CHIEFS = ("fire_chief", "deputy_chief", "assistant_chief")


def _load(revision="a5d17c3e9f42"):
    [path] = list(_VERSIONS.glob(f"*_{revision}_*.py"))
    spec = importlib.util.spec_from_file_location("_staffing_holds", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, step) -> None:
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()


@pytest.fixture
def scratch(monkeypatch):
    module = _load()
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    monkeypatch.setattr(module, "HOLDS", f"{prefix}holds")
    monkeypatch.setattr(module, "POSITIONS", f"{prefix}positions")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {module.POSITIONS} (id VARCHAR(36) PRIMARY KEY, "
            "slug VARCHAR(100), is_system BOOL, permissions JSON)"
        )
        rows = [(slug, slug, True) for slug in CHIEFS]
        rows += [("captain", "captain", True), ("own", "fire_chief", False)]
        for row_id, slug, is_system in rows:
            conn.execute(
                sa.text(f"INSERT INTO {module.POSITIONS} VALUES (:i, :s, :y, :p)"),
                {"i": row_id, "s": slug, "y": is_system, "p": '["members.view"]'},
            )
    yield module, engine
    with engine.begin() as conn:
        conn.exec_driver_sql(f"DROP TABLE IF EXISTS {module.HOLDS}")
        conn.exec_driver_sql(f"DROP TABLE IF EXISTS {module.POSITIONS}")
    engine.dispose()


def _stored(engine, module) -> dict:
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(f"SELECT id, permissions FROM {module.POSITIONS}")
        return {row.id: json.loads(row.permissions) for row in rows}


def test_only_the_seeded_chiefs_gain_the_grant_and_twice_is_once(scratch):
    module, engine = scratch
    for _ in range(2):
        _run(engine, module.upgrade)
        assert _stored(engine, module) == {
            **{slug: ["members.view", GRANT] for slug in CHIEFS},
            "captain": ["members.view"],
            "own": ["members.view"],
        }


def test_the_downgrade_takes_both_back(scratch):
    module, engine = scratch
    _run(engine, module.upgrade)
    for _ in range(2):
        _run(engine, module.downgrade)
        assert set(map(tuple, _stored(engine, module).values())) == {("members.view",)}
        assert not sa.inspect(engine).has_table(module.HOLDS)


def test_the_table_matches_the_model(scratch):
    """With the later revision that adds the warnings: the model is what the
    whole chain builds, not what this one started with."""
    module, engine = scratch
    _run(engine, module.upgrade)
    warnings = _load("f7b3c58d2e14")
    warnings.HOLDS = module.HOLDS
    _run(engine, warnings.upgrade)
    built = {c["name"]: c for c in sa.inspect(engine).get_columns(module.HOLDS)}
    model = StaffingHold.__table__.columns
    assert set(built) == set(model.keys())
    assert {n: c["nullable"] for n, c in built.items()} == {
        c.name: c.nullable for c in model
    }


def test_an_open_hold_is_unique_and_closed_ones_are_not(scratch):
    module, engine = scratch
    _run(engine, module.upgrade)
    insert = sa.text(
        f"INSERT INTO {module.HOLDS} "
        "(id, organization_id, user_id, reason, state, open_key) "
        "VALUES (:id, 'o', 'u', 'officer_decision', :state, :key)"
    )
    with engine.connect() as conn:
        conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
        for row_id in ("a", "b"):
            conn.execute(insert, {"id": row_id, "state": "ended", "key": None})
        conn.execute(insert, {"id": "c", "state": "in_effect", "key": "k"})
        with pytest.raises(sa.exc.IntegrityError):
            conn.execute(insert, {"id": "d", "state": "in_effect", "key": "k"})
        conn.rollback()


def test_the_registry_grants_what_the_migration_does():
    holders = {
        slug for slug, row in DEFAULT_POSITIONS.items() if GRANT in row["permissions"]
    }
    assert holders == set(CHIEFS)
