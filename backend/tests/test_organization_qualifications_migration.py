"""``d82278ce6a85`` adds the table of department-defined qualifications.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables:

* a definition written with only what is required has no description or
  author;
* a department cannot hold one code twice, and two departments can each hold
  the same code;
* deleting the department takes its definitions; deleting the author keeps
  the definition;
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
from app.models.qualification import OrganizationQualification

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_d82278ce6a85_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_org_qualifications", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = ("ORGANIZATIONS", "USERS", "QUALIFICATIONS")


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_name(self):
        assert MIGRATION.QUALIFICATIONS == OrganizationQualification.__tablename__

    def test_columns(self):
        table = OrganizationQualification.__table__
        assert set(table.columns.keys()) == {
            "id",
            "organization_id",
            "code",
            "label",
            "name_key",
            "description",
            "created_by",
            "created_at",
            "updated_at",
        }
        assert table.columns["code"].type.length == 50
        assert table.columns["label"].type.length == 100
        # Folding a name can lengthen it (ß -> ss), so the key has room.
        assert table.columns["name_key"].type.length == 200
        assert table.columns["name_key"].type.collation == "utf8mb4_bin"

    def test_the_unique_constraints_have_the_models_names(self):
        names = {
            c.name
            for c in OrganizationQualification.__table__.constraints
            if isinstance(c, sa.UniqueConstraint)
        }
        assert names == {MIGRATION.UNIQUE_CODE, MIGRATION.UNIQUE_NAME}


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (MIGRATION.ORGANIZATIONS, MIGRATION.USERS):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.ORGANIZATIONS} VALUES ('org1'), ('org2')"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.USERS} VALUES ('user1')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _execute(engine, *statements) -> None:
    with engine.connect() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)
        conn.commit()


def _definition(
    m, row_id, org, code, extra_columns="", extra_values="", name_key=None
) -> str:
    # A name of its own unless the test is about two sharing one.
    return (
        f"INSERT INTO {m.QUALIFICATIONS} (id, organization_id, code, label, "
        f"name_key{extra_columns}) VALUES ('{row_id}', '{org}', '{code}', "
        f"'Label', '{name_key or code}'{extra_values})"
    )


def _count(engine, m) -> int:
    with engine.connect() as conn:
        return int(
            conn.exec_driver_sql(f"SELECT COUNT(*) FROM {m.QUALIFICATIONS}").scalar()
        )


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_names_differing_only_by_an_accent_are_two_names(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _definition(m, "q1", "org1", "dept_cote", name_key="cote rescue"),
            _definition(m, "q2", "org1", "dept_cote_2", name_key="côte rescue"),
        )
        assert _count(scratch.engine, m) == 2

    def test_runs_and_reruns_both_ways(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            assert sa.inspect(conn).has_table(m.QUALIFICATIONS)
        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        with scratch.engine.connect() as conn:
            assert not sa.inspect(conn).has_table(m.QUALIFICATIONS)

    def test_a_rerun_keeps_the_rows_already_there(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(scratch.engine, _definition(m, "q1", "org1", "dept_swimmer"))
        _run(scratch.engine, m.upgrade)
        assert _count(scratch.engine, m) == 1

    def test_a_bare_definition_has_no_description_or_author(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(scratch.engine, _definition(m, "q1", "org1", "dept_swimmer"))
        with scratch.engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT description, created_by, created_at IS NOT NULL, "
                f"updated_at IS NOT NULL FROM {m.QUALIFICATIONS}"
            ).one()
        assert tuple(row) == (None, None, 1, 1)

    def test_a_code_is_one_definitions_within_a_department(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _definition(m, "q1", "org1", "dept_swimmer"),
            _definition(m, "q2", "org2", "dept_swimmer"),
        )
        with pytest.raises(sa.exc.IntegrityError):
            _execute(scratch.engine, _definition(m, "q3", "org1", "dept_swimmer"))
        assert _count(scratch.engine, m) == 2

    def test_a_name_is_one_definitions_within_a_department(self, scratch):
        """Two renames at once each pass the check made in code; the
        database is what refuses the second."""
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _definition(m, "q1", "org1", "dept_a", name_key="rope rescue"),
            _definition(m, "q2", "org2", "dept_a", name_key="rope rescue"),
        )
        with pytest.raises(sa.exc.IntegrityError):
            _execute(
                scratch.engine,
                _definition(m, "q3", "org1", "dept_b", name_key="rope rescue"),
            )
        assert _count(scratch.engine, m) == 2

    def test_deleting_the_department_takes_its_definitions(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _definition(m, "q1", "org1", "dept_swimmer"),
            _definition(m, "q2", "org2", "dept_swimmer"),
            f"DELETE FROM {m.ORGANIZATIONS} WHERE id = 'org1'",
        )
        with scratch.engine.connect() as conn:
            left = conn.exec_driver_sql(
                f"SELECT organization_id FROM {m.QUALIFICATIONS}"
            ).all()
        assert [tuple(r) for r in left] == [("org2",)]

    def test_deleting_the_author_keeps_the_definition(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _definition(m, "q1", "org1", "dept_swimmer", ", created_by", ", 'user1'"),
            f"DELETE FROM {m.USERS} WHERE id = 'user1'",
        )
        with scratch.engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT created_by FROM {m.QUALIFICATIONS}"
            ).one()
        assert tuple(row) == (None,)
