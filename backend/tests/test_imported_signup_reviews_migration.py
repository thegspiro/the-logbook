"""``f97cbf00c822`` creates the imported sign-up review table.

Run for real against MySQL/MariaDB as a uniquely named scratch table beside the
real parents (DDL cannot ride in a rolled-back transaction, and CI's database
user may not CREATE DATABASE):

* upgrade and downgrade each run twice without changing anything the second
  time;
* the column it adds to outside shifts is worked on in a scratch copy of them;
* a database without the parents, which ``create_all`` builds later, is
  skipped;
* columns, nullability, keys and indexes are the model's.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.core.database import Base
from app.models.historical_import import ImportedSignupReview

pytestmark = [pytest.mark.integration]

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261228_0321_f97cbf00c822_imported_signup_reviews.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_imported_signup_reviews", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


REAL = MIGRATION.TABLE
REAL_HOURS = MIGRATION.HOURS


@pytest.fixture
def engine(monkeypatch):
    scratch = f"t{uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(MIGRATION, "TABLE", f"{scratch}_reviews")
    # The migration also adds and drops a column here, so it works on a copy:
    # the rest of the suite needs the real one whole.
    monkeypatch.setattr(MIGRATION, "HOURS", f"{scratch}_hours")
    made = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        with made.connect() as conn:
            conn.exec_driver_sql(
                f"CREATE TABLE `{MIGRATION.HOURS}` LIKE `{REAL_HOURS}`"
            )
            conn.exec_driver_sql(
                f"ALTER TABLE `{MIGRATION.HOURS}` DROP COLUMN {MIGRATION.VOUCHED}"
            )
            conn.commit()
        yield made
    finally:
        with made.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{MIGRATION.TABLE}`")
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{MIGRATION.HOURS}`")
            conn.commit()
        made.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        # As env.py does, so constraints get the models' naming convention.
        context = MigrationContext.configure(
            conn, opts={"target_metadata": Base.metadata}
        )
        with Operations.context(context):
            step()
        conn.commit()


def _built(engine) -> bool:
    with engine.connect() as conn:
        return sa.inspect(conn).has_table(MIGRATION.TABLE)


def _vouched_column(engine):
    with engine.connect() as conn:
        for column in sa.inspect(conn).get_columns(MIGRATION.HOURS):
            if column["name"] == MIGRATION.VOUCHED:
                return column
    return None


def test_upgrade_and_downgrade_each_run_twice(engine):
    for _ in range(2):
        _run(engine, MIGRATION.upgrade)
        assert _built(engine)
        assert _vouched_column(engine)["nullable"] is False
    for _ in range(2):
        _run(engine, MIGRATION.downgrade)
        assert not _built(engine)
        assert _vouched_column(engine) is None


def test_a_database_without_the_parents_is_left_for_create_all(engine, monkeypatch):
    monkeypatch.setattr(
        MIGRATION, "PARENTS", (*MIGRATION.PARENTS, "a_table_nothing_built")
    )
    _run(engine, MIGRATION.upgrade)
    assert not _built(engine)


def test_the_shape_is_the_models(engine):
    _run(engine, MIGRATION.upgrade)
    model = ImportedSignupReview.__table__
    assert model.name == REAL

    def named(name: str) -> str:
        return name.replace(REAL, MIGRATION.TABLE)

    with engine.connect() as conn:
        inspector = sa.inspect(conn)
        table = MIGRATION.TABLE
        assert {
            c["name"]: (c["type"].compile(engine.dialect).split(" ")[0], c["nullable"])
            for c in inspector.get_columns(table)
        } == {
            c["name"]: (c["type"].compile(engine.dialect).split(" ")[0], c["nullable"])
            for c in inspector.get_columns(REAL)
        }
        assert {
            fk["constrained_columns"][0]: (
                fk["referred_table"],
                (fk.get("options") or {}).get("ondelete"),
            )
            for fk in inspector.get_foreign_keys(table)
        } == {
            next(iter(fk.constraint.columns)).name: (fk.column.table.name, fk.ondelete)
            for fk in model.foreign_keys
        }
        assert {
            (u["name"], tuple(u["column_names"]))
            for u in inspector.get_unique_constraints(table)
        } == {
            (named(u.name), tuple(c.name for c in u.columns))
            for u in model.constraints
            if isinstance(u, sa.UniqueConstraint)
        }
        indexes = {i["name"]: i["column_names"] for i in inspector.get_indexes(table)}
        for index in model.indexes:
            assert indexes[named(index.name)] == [c.name for c in index.columns]
        assert {c["name"] for c in inspector.get_check_constraints(table)} >= {
            named(c.name)
            for c in model.constraints
            if isinstance(c, sa.CheckConstraint) and c.name
        }
