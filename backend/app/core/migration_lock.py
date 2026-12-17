from sqlalchemy import text
from sqlalchemy.engine import Connection

MIGRATION_LOCK_NAME = "the_logbook_migrations"
MIGRATION_LOCK_TIMEOUT = 300
MIGRATION_LOCK_ATTRIBUTE = "logbook_migration_lock_held"


def acquire_migration_lock(connection: Connection) -> None:
    result = connection.execute(
        text("SELECT GET_LOCK(:name, :timeout)"),
        {"name": MIGRATION_LOCK_NAME, "timeout": MIGRATION_LOCK_TIMEOUT},
    )
    if result.scalar() != 1:
        raise RuntimeError(
            f"Could not acquire migration lock within {MIGRATION_LOCK_TIMEOUT}s. "
            "Another process may be stuck. Check for long-running DDL queries."
        )
