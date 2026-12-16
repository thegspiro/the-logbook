import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from alembic import command, op
from alembic.autogenerate.api import AutogenContext, RevisionContext
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import CheckConstraint, Column, Integer
from sqlalchemy.dialects import mysql

from app.core.database import Base
from app.core.migration_lock import MIGRATION_LOCK_ATTRIBUTE

BACKEND = Path(__file__).resolve().parents[1]

pytestmark = pytest.mark.unit


@pytest.fixture
def alembic_config():
    config = Config()
    config.set_main_option("script_location", str(BACKEND / "alembic"))
    return config


@pytest.fixture
def migration_connection():
    with patch("sqlalchemy.engine_from_config") as create_engine:
        connection = (
            create_engine.return_value.connect.return_value.__enter__.return_value
        )
        connection.dialect = mysql.dialect()
        connection.execute.return_value.scalar.return_value = 1
        yield connection


@pytest.mark.parametrize("startup_holds_lock", [False, True])
def test_upgrade_waits_for_migration_lock(
    alembic_config, migration_connection, startup_holds_lock
):
    if startup_holds_lock:
        alembic_config.attributes[MIGRATION_LOCK_ATTRIBUTE] = True

    def verify_lock_before_migrating():
        statements = [
            str(call.args[0]) for call in migration_connection.execute.call_args_list
        ]
        if startup_holds_lock:
            assert not any("GET_LOCK" in statement for statement in statements)
        else:
            assert statements[0] == "SELECT GET_LOCK(:name, :timeout)"
        assert "SET SESSION foreign_key_checks = 0" in statements

    migration = MagicMock(side_effect=verify_lock_before_migrating)
    with patch.object(MigrationContext, "run_migrations", migration):
        command.upgrade(alembic_config, "head")

    migration.assert_called_once()


def test_upgrade_refuses_to_run_when_lock_times_out(
    alembic_config, migration_connection
):
    migration_connection.execute.return_value.scalar.return_value = 0

    with (
        patch.object(MigrationContext, "run_migrations") as migrate,
        pytest.raises(RuntimeError, match="Could not acquire migration lock"),
    ):
        command.upgrade(alembic_config, "head")

    migrate.assert_not_called()
    migration_connection.execute.assert_called_once()


def test_normal_upgrade_does_not_import_models():
    # conftest has already imported the models in this pytest process.
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys; from alembic.config import main; "
            "main(argv=['upgrade', '--sql', 'base']); "
            "assert 'app.models' not in sys.modules",
        ],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("offline", [False, True])
def test_upgrade_applies_constraint_naming_convention(
    alembic_config, migration_connection, offline
):
    def verify_constraint_name():
        table = op.create_table(
            "sample",
            Column("value", Integer),
            CheckConstraint("value >= 0", name="nonnegative"),
        )
        assert any(
            constraint.name == "ck_sample_nonnegative"
            for constraint in table.constraints
        )

    with patch.object(
        MigrationContext, "run_migrations", side_effect=verify_constraint_name
    ):
        command.upgrade(alembic_config, "head", sql=offline)


def test_autogenerate_still_receives_registered_model_metadata(
    alembic_config, migration_connection
):
    def verify_metadata(_revision_context, _revision, migration_context):
        assert (
            AutogenContext(migration_context, autogenerate=False).metadata
            is Base.metadata
        )

    with (
        patch.object(MigrationContext, "get_current_heads", return_value=()),
        patch.object(
            RevisionContext, "run_autogenerate", autospec=True
        ) as autogenerate,
    ):
        autogenerate.side_effect = verify_metadata
        command.check(alembic_config)

    autogenerate.assert_called_once()
