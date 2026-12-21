"""Migration b44fd2e5aeb9: restricted event audience, run with rows present.

Every event that existed before the columns did must come out unrestricted
and in person, so the upgrade hides nothing from anyone (Pitfall #35). Run on
SQLite against a minimal copy of the tables it touches.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_b44fd2e5aeb9_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

pytestmark = pytest.mark.unit


def _migration():
    spec = importlib.util.spec_from_file_location("restricted_audience", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def engine():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        for table in ("organizations", "positions", "users"):
            conn.execute(sa.text(f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(
            sa.text(
                "CREATE TABLE events (id VARCHAR(36) PRIMARY KEY, title VARCHAR(200))"
            )
        )
        conn.execute(
            sa.text(
                "INSERT INTO events (id, title) VALUES ('e1', 'Drill'), ('e2', 'Meeting')"
            )
        )
    return engine


def _run(engine, step):
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()


def _columns(engine, table):
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


class TestUpgradeWithRows:
    def test_existing_events_stay_visible_and_in_person(self, engine):
        _run(engine, _migration().upgrade)

        with engine.connect() as conn:
            rows = conn.execute(
                sa.text(
                    "SELECT id, is_restricted, attendance_mode, virtual_meeting_url "
                    "FROM events ORDER BY id"
                )
            ).all()
        assert [tuple(r) for r in rows] == [
            ("e1", 0, "in_person", None),
            ("e2", 0, "in_person", None),
        ]
        assert "event_audience_entries" in sa.inspect(engine).get_table_names()

    def test_running_it_twice_changes_nothing(self, engine):
        module = _migration()
        _run(engine, module.upgrade)
        _run(engine, module.upgrade)

        assert {"is_restricted", "attendance_mode", "virtual_meeting_url"} <= (
            _columns(engine, "events")
        )

    def test_an_audience_row_must_name_one_thing(self, engine):
        _run(engine, _migration().upgrade)

        with engine.begin() as conn:
            conn.execute(sa.text("INSERT INTO organizations (id) VALUES ('o1')"))
            conn.execute(sa.text("INSERT INTO positions (id) VALUES ('p1')"))

        def insert_a_member_row_naming_a_position():
            with engine.begin() as conn:
                conn.execute(
                    sa.text(
                        "INSERT INTO event_audience_entries "
                        "(id, organization_id, event_id, kind, position_id, user_id) "
                        "VALUES ('a1', 'o1', 'e1', 'member_added', 'p1', NULL)"
                    )
                )

        with pytest.raises(sa.exc.IntegrityError):
            insert_a_member_row_naming_a_position()


class TestDowngrade:
    def test_it_removes_what_the_upgrade_added(self, engine):
        module = _migration()
        _run(engine, module.upgrade)
        _run(engine, module.downgrade)

        assert "event_audience_entries" not in sa.inspect(engine).get_table_names()
        assert _columns(engine, "events") == {"id", "title"}
        with engine.connect() as conn:
            assert conn.execute(sa.text("SELECT COUNT(*) FROM events")).scalar() == 2
