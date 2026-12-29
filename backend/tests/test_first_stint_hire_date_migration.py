"""Migration 7e4c1b93d5af: a stored first stint is tied to the hire date.

Run with rows present (CLAUDE.md pitfall #35).
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
[PATH] = VERSIONS.glob("*_7e4c1b93d5af_*.py")


def _run(connection, step="upgrade"):
    spec = importlib.util.spec_from_file_location("first_stint", PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with Operations.context(MigrationContext.configure(connection)):
        getattr(module, step)()


@pytest.fixture
def connection():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        yield conn
    engine.dispose()


def _tables(connection):
    connection.execute(sa.text("CREATE TABLE users (id TEXT, hire_date DATE)"))
    connection.execute(
        sa.text(
            "CREATE TABLE member_service_periods "
            "(id TEXT, user_id TEXT, start_date DATE)"
        )
    )


def _state(connection):
    hired = dict(connection.execute(sa.text("SELECT id, hire_date FROM users")).all())
    stints = dict(
        connection.execute(
            sa.text("SELECT id, start_date FROM member_service_periods")
        ).all()
    )
    return hired, stints


def test_each_first_stint_is_tied_to_the_hire_date(connection):
    _tables(connection)
    connection.execute(
        sa.text(
            "INSERT INTO users VALUES "
            "('later', '2010-01-01'), ('earlier', '2010-01-01'), "
            "('linked', '2010-01-01'), ('no-hire', NULL), "
            "('unknown', NULL), ('none', '2015-01-01')"
        )
    )
    connection.execute(
        sa.text(
            "INSERT INTO member_service_periods VALUES "
            # Starts after the hire date on file.
            "('later-2', 'later', '2020-01-01'), "
            "('later-1', 'later', '2012-06-01'), "
            # Entered before the stint that was tied to the hire date.
            "('earlier-2', 'earlier', NULL), "
            "('earlier-1', 'earlier', '1998-05-01'), "
            "('linked-1', 'linked', NULL), "
            "('linked-2', 'linked', '2018-01-01'), "
            "('no-hire-1', 'no-hire', '2021-02-03'), "
            "('unknown-1', 'unknown', NULL), "
            "('unknown-2', 'unknown', '2019-01-01')"
        )
    )

    _run(connection)
    settled = _state(connection)

    assert settled == (
        {
            "later": "2012-06-01",
            "earlier": "1998-05-01",
            "linked": "2010-01-01",
            "no-hire": "2021-02-03",
            "unknown": None,
            "none": "2015-01-01",
        },
        {
            "later-1": None,
            "later-2": "2020-01-01",
            "earlier-1": None,
            "earlier-2": "2010-01-01",
            "linked-1": None,
            "linked-2": "2018-01-01",
            "no-hire-1": None,
            "unknown-1": None,
            "unknown-2": "2019-01-01",
        },
    )

    _run(connection)
    assert _state(connection) == settled
    _run(connection, "downgrade")
    assert _state(connection) == settled


def test_a_database_without_the_tables_is_left_alone(connection):
    _run(connection)
    assert sa.inspect(connection).get_table_names() == []
