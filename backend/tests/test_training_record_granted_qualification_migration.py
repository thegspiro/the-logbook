"""``bd1d36c26e86`` records on each training record what it conferred.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables:

* a completed record takes what its course certifies, and the course it is
  on; a failed, unfinished or course-less one takes nothing;
* another department's course of the same id confers nothing here;
* a record that already carries a value keeps it, so a rerun changes nothing;
* the step is skipped where it is already done, both ways.
"""

import importlib.util
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.training import TrainingCourse, TrainingRecord

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_bd1d36c26e86_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_granted_qualification", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = ("RECORDS", "COURSES")


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_names(self):
        assert MIGRATION.RECORDS == TrainingRecord.__tablename__
        assert MIGRATION.COURSES == TrainingCourse.__tablename__

    def test_columns(self):
        columns = TrainingRecord.__table__.columns
        assert columns[MIGRATION.COLUMN].type.length == 50
        assert columns[MIGRATION.COLUMN].nullable
        assert columns[MIGRATION.COURSE_COLUMN].type.length == 36
        assert columns[MIGRATION.COURSE_COLUMN].nullable
        # Wide enough for anything a course can certify.
        assert (
            columns[MIGRATION.COLUMN].type.length
            >= TrainingCourse.__table__.columns["grants_qualification"].type.length
        )


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.COURSES} (id VARCHAR(36) PRIMARY KEY, "
            "organization_id VARCHAR(36) NOT NULL, "
            "grants_qualification VARCHAR(50) NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.RECORDS} (id VARCHAR(36) PRIMARY KEY, "
            "organization_id VARCHAR(36) NOT NULL, course_id VARCHAR(36) NULL, "
            "status VARCHAR(20) NOT NULL, passed TINYINT(1) NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.COURSES} VALUES "
            "('emt', 'org1', 'emt'), ('cpr', 'org1', NULL), "
            "('theirs', 'org2', 'paramedic')"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.RECORDS} VALUES "
            "('done', 'org1', 'emt', 'completed', NULL), "
            "('passed', 'org1', 'emt', 'completed', 1), "
            "('failed', 'org1', 'emt', 'completed', 0), "
            "('booked', 'org1', 'emt', 'scheduled', NULL), "
            "('cancelled', 'org1', 'emt', 'cancelled', 1), "
            "('plain', 'org1', 'cpr', 'completed', 1), "
            "('loose', 'org1', NULL, 'completed', 1), "
            "('crossed', 'org1', 'theirs', 'completed', 1)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _stamps(engine) -> dict:
    m = MIGRATION
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(
            f"SELECT id, {m.COLUMN}, {m.COURSE_COLUMN} FROM {m.RECORDS}"
        ).all()
    return {row[0]: (row[1], row[2]) for row in rows}


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(MIGRATION.RECORDS)}


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_only_a_standing_completion_is_stamped(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        assert _stamps(scratch.engine) == {
            "done": ("emt", "emt"),
            "passed": ("emt", "emt"),
            "failed": (None, None),
            "booked": (None, None),
            "cancelled": (None, None),
            "plain": (None, None),
            "loose": (None, None),
            "crossed": (None, None),
        }

    def test_a_rerun_keeps_what_is_there(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(
                f"UPDATE {m.COURSES} SET grants_qualification = 'paramedic' "
                "WHERE id = 'emt'"
            )
            conn.commit()
        _run(scratch.engine, m.upgrade)
        assert _stamps(scratch.engine)["done"] == ("emt", "emt")

    def test_runs_and_reruns_both_ways(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        assert {m.COLUMN, m.COURSE_COLUMN} <= _columns(scratch.engine)
        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        assert not {m.COLUMN, m.COURSE_COLUMN} & _columns(scratch.engine)
        _run(scratch.engine, m.upgrade)
        assert _stamps(scratch.engine)["done"] == ("emt", "emt")

    def test_skipped_where_the_table_is_absent(self, scratch):
        m = MIGRATION
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE {m.RECORDS}")
            conn.commit()
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.downgrade)
