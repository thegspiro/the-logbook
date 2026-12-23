"""Startup never empties a database that holds data.

A database with no ``alembic_version`` row, or one stamped with the revision
the initial SQL writes, is taken for a new install, and a new install starts
by dropping every table. A hand-made dump loaded without ``alembic_version``,
another application's database named by mistake in ``DB_NAME``, or a stamp
reset by hand all look exactly like that, so startup has to look for rows
before it drops anything.
"""

import re
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool

import main

pytestmark = pytest.mark.unit


def _engine(*statements: str):
    engine = create_engine("sqlite://", poolclass=StaticPool)
    with engine.begin() as conn:
        for statement in statements:
            conn.execute(text(statement))
    return engine


def _start(engine):
    script_dir = MagicMock()
    script_dir.walk_revisions.return_value = []
    script_dir.get_current_head.return_value = "new"
    with (
        patch.object(main, "_cleanup_duplicate_revisions"),
        patch.object(main, "startup_status", main.StartupStatus()),
        patch("alembic.script.ScriptDirectory.from_config", return_value=script_dir),
        patch("sqlalchemy.create_engine", return_value=engine),
        patch.object(main, "_wait_for_mysql"),
        patch.object(main, "acquire_migration_lock"),
        patch.object(main, "_fast_path_init") as initialize,
        patch.object(main, "validate_schema", return_value=(True, [])),
    ):
        try:
            main.run_migrations()
            error = None
        except RuntimeError as exc:
            error = str(exc)
    return initialize, error


STAMP = "CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)"


@pytest.mark.parametrize("stamped", [True, False])
def test_a_department_without_a_usable_stamp_is_not_dropped(stamped):
    statements = [
        "CREATE TABLE users (id VARCHAR(36))",
        "INSERT INTO users VALUES ('u1')",
        STAMP,
    ]
    if stamped:
        statements.append(
            f"INSERT INTO alembic_version VALUES ('{main.INITIAL_SQL_REVISION}')"
        )

    initialize, error = _start(_engine(*statements))

    initialize.assert_not_called()
    assert error is not None
    assert "users" in error
    assert "docs/BACKUP.md" in error


def test_another_applications_table_is_not_dropped():
    initialize, error = _start(
        _engine(
            STAMP,
            'CREATE TABLE "wp-posts" (id INTEGER)',
            'INSERT INTO "wp-posts" VALUES (1)',
        )
    )

    initialize.assert_not_called()
    assert error is not None
    assert "wp-posts" in error


def test_what_an_interrupted_first_start_left_is_still_cleared():
    # Seed rows are written before the stamp, so a first start that stopped
    # between the two leaves exactly this and has to be able to start over.
    initialize, error = _start(
        _engine(
            STAMP,
            "CREATE TABLE users (id VARCHAR(36))",
            "CREATE TABLE apparatus_types (id VARCHAR(36))",
            "INSERT INTO apparatus_types VALUES ('t1')",
        )
    )

    assert error is None
    initialize.assert_called_once()


def test_an_empty_database_is_initialized():
    initialize, error = _start(_engine(STAMP))

    assert error is None
    initialize.assert_called_once()


def test_every_table_the_seed_files_write_is_known():
    # A seed table missing from the list would make every interrupted first
    # start look like a department's data and refuse to finish.
    versions = Path(main.__file__).parent / "alembic" / "versions"
    written = set()
    for name in main.SEED_DATA_FILES:
        source = (versions / name).read_text()
        written |= set(re.findall(r"\btable\(\s*\"(\w+)\"", source))

    assert written == main.SEEDED_TABLES
