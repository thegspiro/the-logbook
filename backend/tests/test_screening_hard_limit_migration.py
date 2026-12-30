"""Migration b7d2c49e61a8: the hard limit, follow-up, and what a reminder was for.

Run against the real MySQL/MariaDB the integration job provides, on scratch
copies of the three tables with rows already in them (CLAUDE.md pitfall #35).
SQLite has no rule that the record's foreign key needs an index at every step,
which is why the new unique key is built before the old one is dropped.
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
MATCHES = sorted(VERSIONS.glob("*_b7d2c49e61a8_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

REQUIREMENTS = "zz_mig_limit_requirements"
RECORDS = "zz_mig_limit_records"
SENDS = "zz_mig_limit_sends"
OLD_KEY = "uq_screening_awaiting_reminder"
NEW_KEY = "uq_screening_awaiting_reminder_topic"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("hard_limit", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._REQUIREMENTS = REQUIREMENTS
    module._RECORDS = RECORDS
    module._SENDS = SENDS
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _drop(connection):
    for table in (SENDS, RECORDS, REQUIREMENTS):
        connection.execute(sa.text(f"DROP TABLE IF EXISTS {table}"))


def _execute(engine, statement):
    with engine.begin() as connection:
        connection.execute(sa.text(statement))


def _rows(engine, query):
    with engine.begin() as connection:
        return [tuple(row) for row in connection.execute(sa.text(query))]


def _keys(engine):
    return {key["name"] for key in sa.inspect(engine).get_unique_constraints(SENDS)}


@pytest.fixture
def engine():
    url = settings.DATABASE_URL.replace("+aiomysql", "+pymysql")
    database = sa.create_engine(url)
    with database.begin() as connection:
        _drop(connection)
        for statement in (
            f"CREATE TABLE {REQUIREMENTS} (id VARCHAR(36) PRIMARY KEY)",
            f"CREATE TABLE {RECORDS} (id VARCHAR(36) PRIMARY KEY)",
            f"CREATE TABLE {SENDS} (id VARCHAR(36) PRIMARY KEY, "
            "screening_record_id VARCHAR(36) NOT NULL, "
            "recipient_id VARCHAR(36) NOT NULL, "
            "waited_days INTEGER NOT NULL, "
            f"CONSTRAINT {OLD_KEY} "
            "UNIQUE (screening_record_id, recipient_id, waited_days), "
            "CONSTRAINT zz_mig_limit_send_record FOREIGN KEY (screening_record_id) "
            f"REFERENCES {RECORDS} (id) ON DELETE CASCADE)",
            f"INSERT INTO {REQUIREMENTS} VALUES ('req')",
            f"INSERT INTO {RECORDS} VALUES ('rec')",
            f"INSERT INTO {SENDS} VALUES "
            "('s30', 'rec', 'officer', 30), ('s60', 'rec', 'officer', 60)",
        ):
            connection.execute(sa.text(statement))
    yield database
    with database.begin() as connection:
        _drop(connection)
    database.dispose()


def test_stored_rows_keep_their_meaning(engine):
    _run(engine, "upgrade")

    assert _rows(engine, f"SELECT id, topic FROM {SENDS} ORDER BY id") == [
        ("s30", "waiting"),
        ("s60", "waiting"),
    ]
    # No limit and no follow-up, so nobody's clearance moves on upgrade.
    assert _rows(engine, f"SELECT hard_limit_months FROM {REQUIREMENTS}") == [(None,)]
    assert _rows(engine, f"SELECT follow_up_needed, follow_up_due FROM {RECORDS}") == [
        (None, None)
    ]


def test_another_kind_of_reminder_fits_on_the_same_day(engine):
    _run(engine, "upgrade")
    insert = (
        f"INSERT INTO {SENDS} (id, screening_record_id, recipient_id, topic, "
        "waited_days) VALUES ('{}', 'rec', 'officer', 'limit:2027-03-01', 30)"
    )

    _execute(engine, insert.format("l30"))
    with pytest.raises(sa.exc.IntegrityError):
        _execute(engine, insert.format("again"))
    assert _keys(engine) == {NEW_KEY}


def test_downgrade_keeps_the_waiting_rows_and_can_be_repeated(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    _execute(
        engine,
        f"INSERT INTO {SENDS} (id, screening_record_id, recipient_id, topic, "
        "waited_days) VALUES ('l30', 'rec', 'officer', 'limit:2027-03-01', 30)",
    )

    _run(engine, "downgrade")
    _run(engine, "downgrade")

    assert _rows(engine, f"SELECT id FROM {SENDS} ORDER BY id") == [("s30",), ("s60",)]
    assert _keys(engine) == {OLD_KEY}
    for table, column in (
        (SENDS, "topic"),
        (RECORDS, "follow_up_needed"),
        (REQUIREMENTS, "hard_limit_months"),
    ):
        names = {c["name"] for c in sa.inspect(engine).get_columns(table)}
        assert column not in names
