"""Migration dc867b3cb490: a time of day for a scheduled screening.

Run against the real MySQL/MariaDB the integration job provides, on scratch
copies of the two tables with rows already in them (CLAUDE.md pitfall #35).
SQLite cannot stand in here: what is being proved is that the widened unique
key is built before the old one is dropped, which MySQL needs for the record
column's foreign key, and SQLite has no such rule.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings

pytestmark = pytest.mark.integration

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_dc867b3cb490_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

RECORDS = "zz_mig_screening_records"
NOTICES = "zz_mig_screening_schedule_notices"


def _migration():
    spec = importlib.util.spec_from_file_location("appointment_time", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.RECORDS = RECORDS
    module.NOTICES = NOTICES
    return module


@pytest.fixture
def engine():
    url = settings.DATABASE_URL.replace("+aiomysql", "+pymysql")
    database = sa.create_engine(url)
    with database.begin() as connection:
        connection.execute(sa.text(f"DROP TABLE IF EXISTS {NOTICES}"))
        connection.execute(sa.text(f"DROP TABLE IF EXISTS {RECORDS}"))
        connection.execute(
            sa.text(
                f"CREATE TABLE {RECORDS} (id VARCHAR(36) PRIMARY KEY, "
                "scheduled_date DATE NULL)"
            )
        )
        connection.execute(
            sa.text(
                f"CREATE TABLE {NOTICES} ("
                "id VARCHAR(36) PRIMARY KEY, "
                "screening_record_id VARCHAR(36) NOT NULL, "
                "scheduled_date DATE NOT NULL, "
                "sent_at DATETIME NULL, "
                "CONSTRAINT uq_screening_schedule_notice "
                "UNIQUE (screening_record_id, scheduled_date), "
                f"CONSTRAINT zz_mig_notice_record FOREIGN KEY (screening_record_id) "
                f"REFERENCES {RECORDS} (id) ON DELETE CASCADE)"
            )
        )
        connection.execute(
            sa.text(f"INSERT INTO {RECORDS} VALUES ('rec', '2027-01-12')")
        )
        connection.execute(
            sa.text(
                f"INSERT INTO {NOTICES} VALUES "
                "('n1', 'rec', '2027-01-10', '2026-12-01 10:00:00'), "
                "('n2', 'rec', '2027-01-12', '2026-12-02 10:00:00')"
            )
        )
    yield database
    with database.begin() as connection:
        connection.execute(sa.text(f"DROP TABLE IF EXISTS {NOTICES}"))
        connection.execute(sa.text(f"DROP TABLE IF EXISTS {RECORDS}"))
    database.dispose()


def _run(engine, step):
    module = _migration()
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _uniques(engine):
    return {u["name"] for u in sa.inspect(engine).get_unique_constraints(NOTICES)}


def _insert(engine, row_id, on, at, sent):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                f"INSERT INTO {NOTICES} (id, screening_record_id, scheduled_date, "
                "scheduled_time_key, sent_at) VALUES (:id, 'rec', :on, :at, :sent)"
            ),
            {"id": row_id, "on": on, "at": at, "sent": sent},
        )


class TestAppointmentTimeMigration:
    def test_existing_confirmations_read_as_having_no_time(self, engine):
        _run(engine, "upgrade")

        with engine.begin() as connection:
            rows = connection.execute(
                sa.text(f"SELECT id, scheduled_time_key FROM {NOTICES} ORDER BY id")
            ).fetchall()
        assert [tuple(r) for r in rows] == [("n1", ""), ("n2", "")]
        assert _uniques(engine) == {"uq_screening_schedule_notice_at"}
        columns = {c["name"] for c in sa.inspect(engine).get_columns(RECORDS)}
        assert "scheduled_time" in columns

    def test_the_new_key_allows_a_new_time_and_refuses_a_repeat(self, engine):
        _run(engine, "upgrade")

        _insert(engine, "n3", "2027-01-12", "09:30", "2026-12-03 10:00:00")
        with pytest.raises(sa.exc.IntegrityError):
            _insert(engine, "n4", "2027-01-12", "09:30", "2026-12-04 10:00:00")

    def test_runs_twice(self, engine):
        _run(engine, "upgrade")
        _run(engine, "upgrade")
        assert _uniques(engine) == {"uq_screening_schedule_notice_at"}

    def test_downgrade_keeps_the_newest_confirmation_of_each_day(self, engine):
        _run(engine, "upgrade")
        _insert(engine, "n3", "2027-01-12", "09:30", "2026-12-03 10:00:00")

        _run(engine, "downgrade")

        with engine.begin() as connection:
            ids = [
                r[0]
                for r in connection.execute(
                    sa.text(f"SELECT id FROM {NOTICES} ORDER BY id")
                ).fetchall()
            ]
        assert ids == ["n1", "n3"]
        assert _uniques(engine) == {"uq_screening_schedule_notice"}
