"""
The Logbook - Backend Entry Point (FastAPI)

This is the main entry point for the backend API server.
It initializes the FastAPI application, sets up middleware,
connects to the database, and configures routes.
"""

import os
import signal
import time
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.utils import is_body_allowed_for_status_code
from loguru import logger
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware
from starlette.routing import Route

from app.api.public import responses as public_responses
from app.api.public.branding import router as public_branding_router
from app.api.public.calendar import router as public_calendar_router
from app.api.public.display import router as public_display_router
from app.api.public.event_guest import router as public_event_guest_router
from app.api.public.finance_approvals import router as finance_approvals_router
from app.api.public.follow_up_forms import router as public_follow_up_forms_router
from app.api.public.forms import router as public_forms_router
from app.api.public.history import open_router as public_history_open_router
from app.api.public.history import router as public_history_router
from app.api.public.integrations_webhook import router as integrations_webhook_router
from app.api.public.legal import router as public_legal_router
from app.api.public.mcp_oauth import router as mcp_oauth_router
from app.api.public.minutes import router as public_minutes_router
from app.api.public.paypal_webhook import router as paypal_webhook_router
from app.api.public.portal import router as public_portal_router
from app.api.public.salesforce_webhook import router as sf_webhook_router
from app.api.public.screening_info import router as public_screening_info_router
from app.api.public.security_txt import router as security_txt_router
from app.api.public.shift_evaluations import router as public_shift_evaluations_router
from app.api.public.short_links import router as public_short_links_router
from app.api.public.site import router as public_site_router
from app.api.public.zeffy_webhook import router as zeffy_webhook_router
from app.api.v1.api import api_router
from app.core.cache import cache_manager
from app.core.config import settings
from app.core.database import database_manager
from app.core.error_codes import ErrorCode, resolve_error_code
from app.core.error_reporting import build_error_type, persist_error_log
from app.core.logging import request_id_ctx, setup_logging, setup_sentry
from app.core.migration_lock import (
    MIGRATION_LOCK_ATTRIBUTE,
    MIGRATION_LOCK_NAME,
    acquire_migration_lock,
)
from app.core.migration_recovery import upgrade_skipping_duplicates
from app.core.startup_diagnostics import env_presence_report
from app.core.utils import sanitize_error_message
from app.mcp.constants import MCP_MOUNT_PATH
from app.mcp.server import build_server as build_mcp_server
from app.mcp.server import create_session_manager as create_mcp_session_manager
from app.mcp.transport import McpEndpoint
from app.services.notification_push import register as register_notification_push

# Create rate limiter instance (uses Redis if available, falls back to in-memory)
# SEC: Use settings.REDIS_URL which respects REDIS_SSL (rediss:// scheme).
_rate_limit_storage_uri = settings.REDIS_URL if settings.REDIS_PASSWORD else "memory://"
limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[settings.RATE_LIMIT_DEFAULT],
    storage_uri=_rate_limit_storage_uri,
)

# SEC: In-memory rate limiting is per-process — with multiple workers,
# each has independent counters, effectively multiplying the rate limit.
if _rate_limit_storage_uri == "memory://":
    import logging as _logging

    _logging.getLogger("security").warning(
        "Rate limiter using in-memory storage (per-process). "
        "Set REDIS_PASSWORD to use Redis for shared rate limiting across workers."
    )

setup_logging(
    log_level=settings.LOG_LEVEL,
    log_format=settings.LOG_FORMAT,
    environment=settings.ENVIRONMENT,
)

# Initialize Sentry SDK when enabled
if settings.SENTRY_ENABLED and settings.SENTRY_DSN:
    setup_sentry(
        sentry_dsn=settings.SENTRY_DSN,
        environment=settings.ENVIRONMENT,
        version=settings.VERSION,
    )


# ============================================
# Startup Status Tracking
# ============================================
SCHEMA_RECOVERY_GUIDANCE = (
    "Stop application writes. Preserve the database and uploads and verify a "
    "backup before attempting repair. Check the backend logs, Alembic revision, "
    "and schema differences. Repair the schema only if it is safe to do so; "
    "otherwise restore a verified pre-upgrade backup. See docs/BACKUP.md "
    "(Recover from a failed upgrade). Deleting volumes is destructive and is "
    "only a last resort for a verified disposable installation."
)


class StartupStatus:
    """Tracks startup progress for the health endpoint"""

    def __init__(self):
        self.phase = "initializing"
        self.message = "Starting up..."
        self.migrations_total = 0
        self.migrations_completed = 0
        self.current_migration = None
        self.started_at = datetime.now(timezone.utc)
        self.ready = False
        self.errors = []
        self.detailed_message = None

    def set_phase(
        self, phase: str, message: str, detailed_message: Optional[str] = None
    ):
        import os as _os

        self.phase = phase
        self.message = message
        self.detailed_message = detailed_message
        logger.info(f"Startup [worker {_os.getpid()}]: {message}")

    def set_migration_progress(self, current: str, completed: int, total: int):
        self.current_migration = current
        self.migrations_completed = completed
        self.migrations_total = total
        self.message = f"Running migration {completed}/{total}: {current}"
        self.detailed_message = "Applying database schema changes to keep your data structure up to date. This may take a few minutes on first startup."

    def set_ready(self):
        self.ready = True
        self.phase = "ready"
        self.message = "Server is ready"
        self.detailed_message = None

    def add_error(self, error: str):
        self.errors.append(error)

    def to_dict(self):
        result = {
            "phase": self.phase,
            "message": self.message,
            "ready": self.ready,
            "uptime_seconds": (
                datetime.now(timezone.utc) - self.started_at
            ).total_seconds(),
        }

        if self.detailed_message:
            result["detailed_message"] = self.detailed_message

        if self.migrations_total > 0:
            result["migrations"] = {
                "total": self.migrations_total,
                "completed": self.migrations_completed,
                "current": self.current_migration,
                "progress_percent": (
                    int((self.migrations_completed / self.migrations_total) * 100)
                    if self.migrations_total > 0
                    else 0
                ),
            }

        if self.errors:
            result["errors"] = self.errors

        return result


# Global startup status instance
startup_status = StartupStatus()


@contextmanager
def timeout_context(seconds: int, operation_name: str = "Operation"):
    """
    Context manager for adding timeout to blocking operations.

    Args:
        seconds: Timeout in seconds
        operation_name: Name of operation for error messages

    Raises:
        TimeoutError: If operation exceeds timeout
    """

    def timeout_handler(signum, frame):
        raise TimeoutError(
            f"{operation_name} timed out after {seconds} seconds. "
            "This may indicate a deadlock, infinite loop, or network issue."
        )

    # Set up the signal handler (Unix/Linux only - works in Docker containers)
    original_handler = signal.signal(signal.SIGALRM, timeout_handler)
    signal.alarm(seconds)

    try:
        yield
    finally:
        # Cancel the alarm and restore original handler
        signal.alarm(0)
        signal.signal(signal.SIGALRM, original_handler)


def validate_schema(engine) -> tuple[bool, list[str]]:
    """
    Validate that all expected database tables exist.

    Derives the expected table list from Base.metadata (all SQLAlchemy model
    tables).

    Also spot-checks columns on critical tables to catch schema drift.
    Returns (is_valid, list_of_errors).
    """
    from sqlalchemy import inspect

    errors = []

    try:
        _import_all_models()
        from app.core.database import Base

        inspector = inspect(engine)
        existing_tables = set(inspector.get_table_names())

        # 1. Check all model-based tables exist
        expected_model_tables = set(Base.metadata.tables.keys())
        missing_model = expected_model_tables - existing_tables
        if missing_model:
            errors.append(
                f"Missing {len(missing_model)} model-based table(s): "
                + ", ".join(sorted(missing_model)[:10])
                + (
                    f" ... and {len(missing_model) - 10} more"
                    if len(missing_model) > 10
                    else ""
                )
            )

        # 2. Spot-check columns on critical tables (catches schema drift)
        critical_columns = {
            "organizations": ["id", "name", "slug", "active", "created_at"],
            "users": [
                "id",
                "organization_id",
                "username",
                "email",
                "password_hash",
                "status",
            ],
            "positions": ["id", "organization_id", "name", "slug", "permissions"],
            "onboarding_sessions": ["id", "session_id", "data", "expires_at"],
            "notification_logs": [
                "id",
                "organization_id",
                "channel",
                "category",
                "expires_at",
                "action_url",
            ],
        }
        for table_name, required_columns in critical_columns.items():
            if table_name not in existing_tables:
                continue  # Already reported as missing above
            columns = {col["name"] for col in inspector.get_columns(table_name)}
            missing_cols = [col for col in required_columns if col not in columns]
            if missing_cols:
                errors.append(
                    f"Table '{table_name}' missing columns: {', '.join(missing_cols)}"
                )
    except Exception as e:
        errors.append(f"Schema validation error: {e}")

    return (len(errors) == 0, errors)


def _attempt_schema_repair(engine, original_errors) -> tuple[bool, list[str]]:
    """
    Attempt to repair schema inconsistencies instead of immediately crashing.

    Uses create_all(checkfirst=True) to fill in any missing model-based tables,
    then adds missing columns. Re-validates after repair.

    Returns (is_valid, errors) from the post-repair validation.
    """
    from sqlalchemy import text
    from sqlalchemy.exc import DatabaseError, OperationalError

    logger.warning(
        f"Schema validation found {len(original_errors)} issue(s). "
        "Attempting automatic repair..."
    )
    for err in original_errors:
        logger.warning(f"  Issue: {err}")

    try:
        _import_all_models()
        from app.core.database import Base

        with engine.begin() as conn:
            try:
                conn.execute(text("SET FOREIGN_KEY_CHECKS = 0"))

                # Fill in any missing model-based tables
                logger.info(
                    "Repair: running create_all(checkfirst=True) for missing tables..."
                )
                Base.metadata.create_all(conn, checkfirst=True)
            finally:
                try:
                    conn.execute(text("SET FOREIGN_KEY_CHECKS = 1"))
                except (OperationalError, DatabaseError):
                    logger.debug(
                        "Could not re-enable FOREIGN_KEY_CHECKS during schema repair",
                        exc_info=True,
                    )

        # Fill in any missing columns on existing tables — create_all only
        # handles missing tables, not missing columns.
        _add_missing_model_columns(engine)

        # Re-validate after repair
        schema_valid, schema_errors = validate_schema(engine)
        if schema_valid:
            logger.info("Schema repair successful - all issues resolved")
        else:
            logger.error(
                f"Schema repair incomplete - {len(schema_errors)} issue(s) remain"
            )
        return (schema_valid, schema_errors)

    except Exception as repair_err:
        logger.error(f"Schema repair failed: {repair_err}")
        return (False, original_errors + [f"Repair attempt failed: {repair_err}"])


def _missing_column_ddl(table_name, col, dialect):
    """Build the ``ALTER TABLE … ADD COLUMN`` statement for a missing column.

    The column's ``server_default`` is always carried over, and ``NOT NULL``
    only when a default exists. MySQL fills every existing row with that
    default, so the repaired column holds what the model says it holds. Adding
    it as a bare ``NULL`` left every pre-existing row ``NULL`` in a column the
    model declares ``NOT NULL`` — which is how ``allow_self_checkout`` took the
    medical-supply categories page down with a 500: the response schema needs a
    boolean, and the later Alembic migration skips a column that already exists
    so it never tightened it.

    A ``NOT NULL`` column with no default stays ``NULL``: forcing ``NOT NULL``
    there makes MySQL fill existing rows with ``''`` or ``0``, which for a
    foreign key is a reference to a row that does not exist.
    """
    col_type = col.type.compile(dialect)
    default = dialect.ddl_compiler(dialect, None).get_column_default_string(col)
    default_clause = "" if default is None else " DEFAULT %s" % default
    nullability = "NOT NULL" if not col.nullable and default is not None else "NULL"
    # get_column_default_string() already doubles a literal % for DDL(), which
    # applies %-formatting to its text; escaping it again here stores "50%%".
    return "ALTER TABLE `%s` ADD COLUMN `%s` %s%s %s" % (
        table_name.replace("`", "``"),
        col.name.replace("`", "``"),
        col_type,
        default_clause,
        nullability,
    )


def _add_missing_model_columns(engine):
    """
    Detect and add columns that exist in SQLAlchemy models but are missing
    from the database.

    create_all(checkfirst=True) only creates missing TABLES — it does not
    add missing columns to existing tables.  When the fast-path (or an
    'already exists' stamp-to-head) created the DB from an earlier model
    snapshot, columns added in later model updates will be absent.  This
    function fills that gap with ALTER TABLE … ADD COLUMN.
    """
    from sqlalchemy import inspect
    from sqlalchemy.exc import OperationalError

    _import_all_models()
    from app.core.database import Base

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    added = []

    with engine.begin() as conn:
        for table_name, table in Base.metadata.tables.items():
            if table_name not in existing_tables:
                continue

            existing_cols = {c["name"] for c in inspector.get_columns(table_name)}

            for col in table.columns:
                if col.name in existing_cols:
                    continue

                # Table/column names and defaults come from SQLAlchemy
                # metadata (trusted), not user input.
                from sqlalchemy import DDL

                stmt = DDL(_missing_column_ddl(table_name, col, engine.dialect))
                try:
                    conn.execute(stmt)
                    added.append(f"{table_name}.{col.name}")
                    logger.info(f"Added missing column: {table_name}.{col.name}")
                except OperationalError as e:
                    if "duplicate column" not in str(e).lower():
                        logger.warning(
                            f"Could not add column {table_name}.{col.name}: {e}"
                        )

    if added:
        logger.info(
            f"Schema column repair: added {len(added)} missing column(s): "
            + ", ".join(added)
        )

    return added


# The revision stamped by the initial SQL schema (001_initial_schema.sql)
INITIAL_SQL_REVISION = "20260118_0001"

# The init SQL now only creates alembic_version (no application tables).
# The fast-path drops all non-alembic tables and creates everything fresh.

# Every table a fresh install needs has a model. The one exception,
# 20260201_0016's compliance tables, used to be replayed here and by schema
# repair; nothing read them and d75ecbc15bae retired them (owner, 2026-11-01).
# A table without a model would have to be listed again for both paths.

# Migration files that seed initial system data
SEED_DATA_FILE = "20260203_0023_seed_apparatus_data.py"
SEED_DATA_FILES = [
    "20260203_0023_seed_apparatus_data.py",
    "20260214_2000_seed_facilities_data.py",
    "20260306_0200_seed_nfpa_facility_data.py",
]


def _cleanup_duplicate_revisions(versions_dir, refuse_duplicates=False):
    """
    Detect and remove migration files with duplicate revision IDs, and
    restore previously-staled files that are now needed.

    With ``refuse_duplicates`` (production), a duplicate revision raises
    instead of being renamed away. Renaming takes one migration silently out
    of the chain while startup still logs success, so a production database
    could be left without a schema change nobody knows was skipped. A
    development checkout keeps the self-healing rename, where the usual cause
    is a stale Docker layer or a half-finished git operation.

    Stale migration files can appear when Docker images cache old COPY layers,
    or from incomplete git operations. Duplicate revision IDs crash Alembic's
    revision graph walker with "overlaps with other requested revisions".

    After resolving duplicates, any ``.stale`` files whose revision ID is no
    longer present among active ``.py`` files — but *is* referenced as a
    ``down_revision`` by another migration — are restored.  This handles the
    case where a previous startup incorrectly staled a file that a later code
    change (e.g. renaming the duplicate) has made unique again.

    Also removes stale __pycache__ bytecode in the versions directory.  When
    the host Python version differs from the container version (e.g. 3.11 vs
    3.13), leftover .pyc files can confuse module loaders and cause Alembic
    to silently skip revision scripts.
    """
    import re
    import shutil

    if not os.path.isdir(versions_dir):
        return

    # Remove __pycache__ to avoid stale bytecode from a different Python
    # version (common with Docker bind mounts).
    pycache_dir = os.path.join(versions_dir, "__pycache__")
    if os.path.isdir(pycache_dir):
        try:
            shutil.rmtree(pycache_dir)
            logger.info("Removed stale __pycache__ from migration versions directory")
        except Exception as e:
            logger.debug(f"Could not remove versions __pycache__: {e}")

    revision_re = re.compile(r"^revision\b.*?=\s*['\"](.+?)['\"]", re.MULTILINE)
    down_revision_re = re.compile(
        r"^down_revision\b.*?=\s*(.+?)(?=^\w|\Z)", re.MULTILINE | re.DOTALL
    )

    def parse_down_revisions(content):
        """Return every parent from string and tuple Alembic declarations."""
        match = down_revision_re.search(content)
        if not match:
            return ()
        return tuple(re.findall(r"['\"]([^'\"]+)['\"]", match.group(1)))

    # Map revision ID -> list of (filepath, down_revision)
    rev_to_files: dict[str, list[tuple[str, str, tuple[str, ...]]]] = {}
    for filename in os.listdir(versions_dir):
        if not filename.endswith(".py") or filename.startswith("__"):
            continue
        filepath = os.path.join(versions_dir, filename)
        try:
            with open(filepath, "r") as f:
                content = f.read(2048)  # revision is always near the top
            rev_match = revision_re.search(content)
            if not rev_match:
                continue
            rev_id = rev_match.group(1)
            down_revs = parse_down_revisions(content)
            rev_to_files.setdefault(rev_id, []).append((filepath, filename, down_revs))
        except (OSError, ValueError):
            logger.debug(f"Could not parse migration file: {filename}", exc_info=True)
            continue

    # Build set of down_revisions that other files depend on.
    # A file that is depended on by another file is part of the chain.
    referenced_revisions: set[str] = set()
    for rev_id, files in rev_to_files.items():
        for _, _, down_revs in files:
            referenced_revisions.update(down_revs)

    duplicates = {
        rev_id: sorted(f[1] for f in files)
        for rev_id, files in rev_to_files.items()
        if len(files) > 1
    }
    if duplicates and refuse_duplicates:
        listing = "; ".join(
            f"'{rev_id}' in {', '.join(names)}"
            for rev_id, names in sorted(duplicates.items())
        )
        raise RuntimeError(
            "MIGRATION FAILURE: duplicate Alembic revision id(s) found: "
            f"{listing}. Production refuses to start rather than rename one "
            "file to .stale and skip its schema change. Remove the stale "
            "copy (or rebuild the image without cached layers) so each "
            "revision id appears in exactly one file, then restart. See "
            "docs/UPGRADING.md."
        )

    # For each duplicate, keep the file that's referenced by other migrations
    # (i.e., part of the active chain). Remove extras.
    for rev_id, files in rev_to_files.items():
        if len(files) <= 1:
            continue

        logger.warning(
            f"Duplicate revision '{rev_id}' found in {len(files)} files: "
            f"{[f[1] for f in files]}"
        )

        # Determine which file to keep: the one that is depended on by
        # another migration.  Check both exact revision ID references and
        # slug-form references (e.g. down_revision =
        # "20260303_0200_add_form_integration_type_column" instead of just
        # "20260303_0200").
        # If none or multiple are referenced, keep the one that appears first
        # alphabetically (most likely the original).
        files_sorted = sorted(files, key=lambda f: f[1])
        keep = files_sorted[0]
        for fp, fn, dr in files_sorted:
            slug = fn.removesuffix(".py")
            if slug in referenced_revisions or rev_id in referenced_revisions:
                keep = (fp, fn, dr)
                break

        for fp, fn, dr in files:
            if fp != keep[0]:
                stale_path = fp + ".stale"
                logger.warning(
                    f"Renaming stale duplicate migration: {fn} -> {fn}.stale"
                )
                try:
                    os.rename(fp, stale_path)
                except FileNotFoundError:
                    # Another worker already renamed it — harmless race
                    logger.info(
                        f"Duplicate migration {fn} already handled by another worker"
                    )
                except Exception as rename_err:
                    logger.error(f"Failed to rename {fn}: {rename_err}")

    # -----------------------------------------------------------------
    # Restore .stale files whose revision is no longer duplicated but is
    # needed by the migration chain.  This can happen when a previous
    # startup staled a file, and a subsequent code change resolved the
    # duplicate (e.g. the conflicting migration was renamed to a new
    # revision ID).
    # -----------------------------------------------------------------
    # Rebuild the active revision set after any duplicate cleanup above.
    active_revisions = set()
    active_down_revisions = set()
    for filename in os.listdir(versions_dir):
        if not filename.endswith(".py") or filename.startswith("__"):
            continue
        filepath = os.path.join(versions_dir, filename)
        try:
            with open(filepath, "r") as f:
                content = f.read(2048)
            rev_match = revision_re.search(content)
            if rev_match:
                active_revisions.add(rev_match.group(1))
            active_down_revisions.update(parse_down_revisions(content))
        except (OSError, ValueError):
            continue

    for filename in os.listdir(versions_dir):
        if not filename.endswith(".py.stale"):
            continue
        filepath = os.path.join(versions_dir, filename)
        try:
            with open(filepath, "r") as f:
                content = f.read(2048)
            rev_match = revision_re.search(content)
            if not rev_match:
                continue
            stale_rev = rev_match.group(1)
            stale_slug = filename.removesuffix(".py.stale")
            # Only restore if: (a) this revision is not already provided by
            # an active .py file, and (b) some other migration depends on it
            # (either by exact revision ID or by filename slug).
            is_needed = (
                stale_rev in active_down_revisions
                or stale_slug in active_down_revisions
            )
            if stale_rev not in active_revisions and is_needed:
                restored = filepath.removesuffix(".stale")
                logger.info(
                    f"Restoring previously-staled migration {filename} "
                    f"(revision {stale_rev} needed by chain)"
                )
                try:
                    os.rename(filepath, restored)
                except Exception as restore_err:
                    logger.error(f"Failed to restore {filename}: {restore_err}")
        except (OSError, ValueError):
            continue


def _import_all_models():
    """Import all SQLAlchemy models to ensure Base.metadata is complete."""
    import app.models  # noqa: F401 - triggers __init__.py which imports all models


def _run_migration_file(engine_or_conn, migration_path):
    """
    Run a single Alembic migration file's upgrade() function outside of Alembic.

    Uses Alembic's Operations context so migration code that calls
    op.create_table(), op.bulk_insert(), etc. works correctly.

    Args:
        engine_or_conn: SQLAlchemy Engine (opens new transaction) or
                        Connection (reuses existing transaction for batching).
        migration_path: Path to the Alembic migration .py file.
    """
    import importlib.util

    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext
    from sqlalchemy.engine import Connection

    spec = importlib.util.spec_from_file_location("migration", migration_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load migration module from {migration_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    if isinstance(engine_or_conn, Connection):
        # Reuse existing connection/transaction (batched mode)
        ctx = MigrationContext.configure(engine_or_conn)
        with Operations.context(ctx):
            module.upgrade()
    else:
        # Open new transaction (standalone mode)
        with engine_or_conn.begin() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                module.upgrade()


def _fast_path_init(engine, alembic_cfg, base_dir, head_revision=None):
    """
    Fast-path database initialization for fresh installs.

    Instead of running 39+ individual Alembic migrations (which takes ~20 minutes),
    this creates all tables at once from SQLAlchemy model definitions and then
    handles tables/data that only exist in migration files.

    This reduces first-boot database setup from ~20 minutes to seconds.
    """
    from alembic import command
    from alembic.script import ScriptDirectory
    from sqlalchemy import text

    startup_status.set_phase(
        "migrations",
        "Fast-path: Initializing database schema...",
        "Creating all database tables from model definitions. "
        "This is much faster than running individual migrations.",
    )
    logger.info("Fresh database detected - using fast-path initialization")

    # 1. Import all models so Base.metadata has the complete schema
    _import_all_models()
    from app.core.database import Base

    # 2-5. Drop, create, and seed using SEPARATE connections per phase.
    #    MySQL auto-commits DDL (CREATE/DROP TABLE), which silently commits
    #    any transaction started by engine.begin().  After 184 implicit commits
    #    over a long init, SQLAlchemy's transaction tracker loses sync with
    #    MySQL's actual state, producing "Can't reconnect until invalid
    #    transaction is rolled back" errors.  Using separate connections for
    #    each phase avoids this: each gets a fresh DBAPI connection (NullPool)
    #    and the implicit DDL commits don't corrupt transaction bookkeeping.
    versions_dir = os.path.join(base_dir, "alembic", "versions")

    # 2. Drop ALL existing tables so create_all() starts from a clean slate.
    #    We keep alembic_version since command.stamp() manages it.
    logger.info("Dropping all existing tables for clean recreation...")
    with engine.connect() as conn:
        conn.execute(text("SET FOREIGN_KEY_CHECKS = 0"))
        result = conn.execute(text("SHOW TABLES"))
        tables_to_drop = [row[0] for row in result if row[0] != "alembic_version"]
        if tables_to_drop:
            import re

            _TABLE_NAME_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")
            for tname in tables_to_drop:
                # SEC: Validate table name against strict allowlist pattern
                # to prevent SQL injection via crafted table names.
                if not _TABLE_NAME_RE.match(tname):
                    logger.warning("Skipping table with suspicious name: %r", tname)
                    continue
                conn.execute(text(f"DROP TABLE IF EXISTS `{tname}`"))
        conn.execute(text("SET FOREIGN_KEY_CHECKS = 1"))
        conn.commit()
    logger.info(f"Dropped {len(tables_to_drop)} existing tables")

    # 3. Create ALL tables from current model definitions.
    #    checkfirst=True is used because multiple uvicorn workers may
    #    run this concurrently, and another worker may have already
    #    created some tables. FK_CHECKS=0 skips FK validation during
    #    CREATE TABLE.  Iterates sorted_tables individually for progress
    #    logging so slow environments don't look hung during long runs.
    sorted_tables = Base.metadata.sorted_tables
    total_tables = len(sorted_tables)
    logger.info(f"Creating {total_tables} tables from model definitions...")
    with engine.connect() as conn:
        conn.execute(text("SET FOREIGN_KEY_CHECKS = 0"))
        for i, table in enumerate(sorted_tables, 1):
            table.create(conn, checkfirst=True)
            if i % 25 == 0 or i == total_tables:
                logger.info(f"  Tables created: {i}/{total_tables}")
        conn.execute(text("SET FOREIGN_KEY_CHECKS = 1"))
        conn.commit()
    logger.info(f"All {total_tables} model-based tables created")

    # 4. Insert seed data (apparatus types, statuses, maintenance types, facilities).
    #    Each file gets its own connection via _run_migration_file(engine).
    for seed_file in SEED_DATA_FILES:
        seed_path = os.path.join(versions_dir, seed_file)
        if os.path.exists(seed_path):
            logger.info(f"Inserting seed data from {seed_file}...")
            _run_migration_file(engine, seed_path)
            logger.info(f"Seed data from {seed_file} inserted")

    # 5. Stamp alembic to head so future startups skip all migrations
    try:
        command.stamp(alembic_cfg, "head")
    except Exception as stamp_err:
        # If the revision graph is broken (missing migration file), stamp
        # directly with the manually-resolved head revision ID.
        logger.warning(
            f"command.stamp('head') failed ({stamp_err}). "
            "Falling back to manual head resolution for stamp."
        )
        import re as _stamp_re

        _rev_pat = _stamp_re.compile(
            r"^revision\s*[:=]\s*['\"](.+?)['\"]", _stamp_re.MULTILINE
        )
        _down_pat = _stamp_re.compile(
            r"^down_revision\s*[:=]\s*['\"](.+?)['\"]", _stamp_re.MULTILINE
        )
        _versions_dir = os.path.join(base_dir, "alembic", "versions")
        _all_revs = {}
        _all_down = set()
        for _fn in os.listdir(_versions_dir):
            if not _fn.endswith(".py") or _fn.startswith("_"):
                continue
            try:
                with open(os.path.join(_versions_dir, _fn)) as _mf:
                    _c = _mf.read(2048)
                _rm = _rev_pat.search(_c)
                _dm = _down_pat.search(_c)
                if _rm:
                    _all_revs[_rm.group(1)] = _dm.group(1) if _dm else None
                    if _dm:
                        _all_down.add(_dm.group(1))
            except Exception:
                continue
        _heads = sorted([r for r in _all_revs if r not in _all_down])
        if _heads:
            _manual_head = _heads[-1]
            logger.info(f"Stamping alembic_version to {_manual_head} via SQL")
            with engine.connect() as _sc:
                _sc.execute(text(_ALEMBIC_VERSION_DDL))
                _sc.execute(text("DELETE FROM alembic_version"))
                _sc.execute(
                    text("INSERT INTO alembic_version (version_num) VALUES (:rev)"),
                    {"rev": _manual_head},
                )
                _sc.commit()
        else:
            logger.error("Could not determine head revision for stamp")

    try:
        head_rev = ScriptDirectory.from_config(alembic_cfg).get_current_head()
        logger.info(f"Database stamped to head revision: {head_rev}")
    except Exception:
        logger.info("Database stamped (could not resolve head for display)")
    logger.info("Fast-path database initialization complete")


# Both direct-SQL stamp paths below run on databases that may never have had
# an alembic_version table: the fast path builds the schema from the models
# rather than from migrations, and the recovery path runs after an upgrade that
# failed before Alembic created it. DELETE against a missing table aborts
# startup with a bare 1146, which reads as a corrupt database rather than a
# first-run one. Alembic's own column definition is version_num VARCHAR(32)
# NOT NULL with a primary key, and must stay in sync with it.
_ALEMBIC_VERSION_DDL = (
    "CREATE TABLE IF NOT EXISTS alembic_version ("
    "version_num VARCHAR(32) NOT NULL, "
    "CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num))"
)


def _wait_for_mysql(engine, startup_status):
    """Block until MySQL accepts connections, with exponential backoff.

    The async database_manager.connect() has its own retry loop, but the
    sync engine used for Alembic migrations is a separate connection.
    Without retries here a slow MySQL start (common in Docker) crashes
    the entire application on startup.
    """
    import time as _wait_time

    from sqlalchemy import text
    from sqlalchemy.exc import OperationalError

    max_retries = settings.DB_CONNECT_RETRIES
    retry_delay = settings.DB_CONNECT_RETRY_DELAY
    max_delay = settings.DB_CONNECT_RETRY_MAX_DELAY

    for attempt in range(1, max_retries + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return
        except OperationalError as err:
            if attempt == max_retries:
                logger.error(
                    f"Could not connect to MySQL after {max_retries} attempts. "
                    f"Last error: {err}"
                )
                raise
            logger.warning(
                f"MySQL not ready (attempt {attempt}/{max_retries}): {err}. "
                f"Retrying in {retry_delay}s..."
            )
            startup_status.set_phase(
                "migrations",
                f"Waiting for MySQL (attempt {attempt}/{max_retries})...",
                "MySQL is not yet accepting connections. Retrying with backoff.",
            )
            _wait_time.sleep(retry_delay)
            retry_delay = min(retry_delay * 2, max_delay)


def _revision_parents(script_dir) -> dict[str, tuple[str, ...]]:
    """Each revision id mapped to its parent ids, from the migration scripts."""
    parents: dict[str, tuple[str, ...]] = {}
    for script in script_dir.walk_revisions():
        down = script.down_revision
        if down is None:
            parents[script.revision] = ()
        elif isinstance(down, str):
            parents[script.revision] = (down,)
        else:
            parents[script.revision] = tuple(down)
    return parents


def _read_alembic_heads(engine) -> list[str]:
    """Every row of alembic_version: one per head while branches are unmerged."""
    from sqlalchemy import text

    with engine.connect() as conn:
        rows = conn.execute(text("SELECT version_num FROM alembic_version"))
        return [row[0] for row in rows]


def _write_alembic_heads(engine, heads: list[str]) -> None:
    """Replace alembic_version with ``heads``, in one transaction."""
    from sqlalchemy import text

    with engine.begin() as conn:
        conn.execute(text(_ALEMBIC_VERSION_DDL))
        conn.execute(text("DELETE FROM alembic_version"))
        for head in heads:
            conn.execute(
                text("INSERT INTO alembic_version (version_num) VALUES (:rev)"),
                {"rev": head},
            )


def run_migrations():
    """
    Run Alembic migrations to ensure database schema is up to date.

    Optimized with two paths:
    - Fast-path: For fresh installs (detected by initial SQL revision stamp),
      uses SQLAlchemy create_all() instead of running 39+ individual migrations.
      Reduces first-boot setup from ~20 minutes to seconds.
    - Normal path: For existing installs, runs only pending Alembic migrations.
    """
    import os

    from alembic import command
    from alembic.config import Config
    from alembic.script import ScriptDirectory
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import DatabaseError, OperationalError, ProgrammingError
    from sqlalchemy.pool import NullPool

    startup_status.set_phase("migrations", "Preparing database migrations...")

    base_dir = os.path.dirname(os.path.abspath(__file__))
    alembic_cfg = Config(os.path.join(base_dir, "alembic.ini"))
    alembic_cfg.set_main_option("script_location", os.path.join(base_dir, "alembic"))

    # Clean up duplicate/stale migration files before Alembic loads the graph.
    # Stale files can appear when Docker images cache old COPY layers and the
    # bind-mount doesn't fully override them, or from incomplete git operations.
    versions_dir = os.path.join(base_dir, "alembic", "versions")
    _cleanup_duplicate_revisions(
        versions_dir, refuse_duplicates=settings.ENVIRONMENT == "production"
    )

    # Retry revision graph loading with backoff.  On union filesystems
    # (e.g. Unraid shfs) recently-created migration files may not be
    # immediately visible to Docker bind mounts.
    import time as _time_mod

    _walk_ok = False
    _walk_err = None
    for _attempt in range(1, 4):  # up to 3 attempts
        script_dir = ScriptDirectory.from_config(alembic_cfg)
        try:
            all_revisions = list(script_dir.walk_revisions())
            total_migrations = len(all_revisions)
            _walk_ok = True
            break
        except Exception as walk_err:
            _walk_err = walk_err
            if _attempt < 3:
                logger.warning(
                    f"Revision graph walk failed (attempt {_attempt}/3): "
                    f"{walk_err}. Retrying in {_attempt}s..."
                )
                _time_mod.sleep(_attempt)  # 1s, 2s backoff
            else:
                logger.warning(
                    f"Could not walk revision graph after 3 attempts: " f"{walk_err}"
                )

    if not _walk_ok:
        missing_rev = str(_walk_err).strip("'\"")
        py_files = sorted(
            f
            for f in os.listdir(versions_dir)
            if f.endswith(".py") and not f.startswith("_")
        )
        # Check if the referenced migration file physically exists
        found = any(missing_rev in f for f in py_files)
        logger.warning(
            f"Revision '{missing_rev}' missing from graph. "
            f"{len(py_files)} .py files in versions dir. "
            f"File on disk: {found}"
        )

        # Create a fresh ScriptDirectory (the failed walk corrupts the
        # cached revision map on the old one).
        script_dir = ScriptDirectory.from_config(alembic_cfg)
        total_migrations = len(py_files)
    startup_status.migrations_total = total_migrations

    try:
        head_revision = script_dir.get_current_head()
    except Exception as head_err:
        logger.warning(
            f"Alembic could not resolve head revision: {head_err}. "
            f"Falling back to manual revision chain resolution."
        )
        # Fallback: manually walk the .py files to determine the head.
        # Build revision -> down_revision map, then find the revision
        # that no other revision depends on.
        import re as _re2

        _rev_pat = _re2.compile(r"^revision\b.*?=\s*['\"](.+?)['\"]", _re2.MULTILINE)
        _down_pat = _re2.compile(
            r"^down_revision\b.*?=\s*['\"](.+?)['\"]", _re2.MULTILINE
        )
        _all_revs = {}  # revision -> down_revision
        _all_down = set()
        _migration_files = [
            f
            for f in os.listdir(versions_dir)
            if f.endswith(".py") and not f.startswith("_")
        ]
        for _fname in _migration_files:
            _fpath = os.path.join(versions_dir, _fname)
            try:
                with open(_fpath, "r") as _mf:
                    _content = _mf.read(2048)
                _rm = _rev_pat.search(_content)
                _dm = _down_pat.search(_content)
                if _rm:
                    _rev_id = _rm.group(1)
                    _down_id = _dm.group(1) if _dm else None
                    _all_revs[_rev_id] = _down_id
                    if _down_id:
                        _all_down.add(_down_id)
            except Exception:
                continue
        # Head = a revision that is not referenced as any other's down_revision
        _heads = [r for r in _all_revs if r not in _all_down]
        if len(_heads) == 1:
            head_revision = _heads[0]
            logger.info(f"Manual head resolution succeeded: {head_revision}")
        elif _heads:
            # Multiple heads — pick the latest by sorting revision IDs
            head_revision = sorted(_heads)[-1]
            logger.warning(
                f"Multiple heads found: {_heads}. Using latest: {head_revision}"
            )
        else:
            logger.error(
                "Could not determine any head revision from migration files. "
                "Database migrations will be skipped."
            )
            return
    # get_current_head() returns None, without raising, when the versions
    # directory holds no revisions; that must not reach command.upgrade().
    if head_revision is None:
        logger.error(
            "No head revision found in the migration scripts. "
            "Database migrations will be skipped."
        )
        return
    # NullPool avoids connection pool overhead during DDL-heavy initialization.
    # Matches Alembic's own env.py strategy (pool is discarded after migrations).
    # connect_args are the async engine's own: the timeout makes a hung MySQL
    # fail fast instead of blocking the worker, and DB_SSL / DB_SSL_CA cover the
    # DDL and seed rows written here exactly as they cover the app's traffic.
    # Without them PyMySQL negotiates TLS only opportunistically and never
    # checks the certificate, so a managed database reached across a network
    # (RDS) would be migrated over a channel the app itself refuses to run on.
    engine = create_engine(
        settings.SYNC_DATABASE_URL,
        poolclass=NullPool,
        connect_args=settings.get_db_connect_args(),
    )

    _wait_for_mysql(engine, startup_status)

    # Determine current database revision
    current_rev = None
    try:
        with engine.connect() as conn:
            result = conn.execute(
                text("SELECT version_num FROM alembic_version LIMIT 1")
            )
            row = result.fetchone()
            if row:
                current_rev = row[0]
    except ProgrammingError:
        logger.debug(
            "Could not read alembic_version table (may not exist yet)", exc_info=True
        )

    # Fast exit: already at head - nothing to do
    if current_rev == head_revision:
        startup_status.migrations_completed = total_migrations
        startup_status.set_phase("migrations", "Database schema is up to date")
        logger.info(f"Database schema is already up to date (worker PID {os.getpid()})")

        # Still check for missing columns — create_all(checkfirst=True) during
        # fast-path init only creates missing TABLES, not missing columns on
        # existing tables.  Model updates that add new columns (e.g.
        # notification_logs.category) will be silently absent until repaired.
        try:
            _add_missing_model_columns(engine)
        except Exception as col_err:
            logger.warning(f"Column repair check failed (non-fatal): {col_err}")

        return

    # === ADVISORY LOCK: Serialize migrations across workers ===
    # Multiple uvicorn workers start simultaneously and all try to run
    # migrations. Use a MySQL advisory lock so only ONE worker performs
    # DDL; the others wait then re-check and skip.
    import time as _time

    lock_conn = engine.connect()
    try:
        startup_status.set_phase("migrations", "Acquiring migration lock...")
        acquire_migration_lock(lock_conn)
        alembic_cfg.attributes[MIGRATION_LOCK_ATTRIBUTE] = True
        logger.info(
            f"Acquired migration lock (worker PID {os.getpid()}) - "
            "checking if migrations are needed"
        )

        # Re-check revision after acquiring lock - another worker may have
        # already completed migrations while we were waiting.
        current_rev = None
        try:
            with engine.connect() as check_conn:
                result = check_conn.execute(
                    text("SELECT version_num FROM alembic_version LIMIT 1")
                )
                row = result.fetchone()
                if row:
                    current_rev = row[0]
        except ProgrammingError:
            logger.debug(
                "Could not re-read alembic_version after acquiring lock", exc_info=True
            )

        if current_rev == head_revision:
            startup_status.migrations_completed = total_migrations
            startup_status.set_phase("migrations", "Database schema is up to date")
            logger.info(
                f"Database already at head after acquiring lock (worker PID {os.getpid()}) "
                "- skipping migrations (another worker completed them)"
            )
            return

        # Never reinterpret an unknown revision as a fresh database. Doing so
        # would send an existing database through the destructive fast path.
        if current_rev and current_rev != INITIAL_SQL_REVISION:
            try:
                script_dir.get_revision(current_rev)
            except Exception as rev_err:
                logger.debug(
                    f"Revision lookup failed for '{current_rev}': {rev_err}",
                    exc_info=True,
                )
                startup_status.set_phase("migrations", "Migration version mismatch")
                raise RuntimeError(
                    f"Database migration revision '{current_rev}' is not present "
                    "in this release. Refusing destructive fresh-database "
                    "initialization; restore the missing migration or repair the "
                    "revision explicitly."
                ) from rev_err

        # === FAST-PATH: Fresh database initialization ===
        # On first boot, the SQL init script stamps to INITIAL_SQL_REVISION.
        # Instead of running 39+ individual migrations (~20 min), create all
        # tables from model definitions in one batch (seconds).
        #
        # Self-healing: retries once on failure. Because MySQL auto-commits DDL,
        # a partial failure leaves orphaned tables. The retry drops everything
        # and starts from a clean slate, recovering without manual intervention.
        if current_rev == INITIAL_SQL_REVISION or current_rev is None:
            max_attempts = 2
            for attempt in range(1, max_attempts + 1):
                try:
                    with timeout_context(3600, "Fast-path database initialization"):
                        _fast_path_init(engine, alembic_cfg, base_dir, head_revision)
                    break  # Success
                except Exception as init_error:
                    if attempt < max_attempts:
                        logger.warning(
                            f"Fast-path attempt {attempt} failed: {init_error}. "
                            "Retrying (the retry will drop all tables and start clean)..."
                        )
                        startup_status.set_phase(
                            "migrations",
                            "Retrying database initialization...",
                            "First attempt failed. Retrying with a clean slate.",
                        )
                        _time.sleep(2)
                    else:
                        raise

            startup_status.migrations_completed = total_migrations
            startup_status.set_phase("migrations", "Validating database schema...")

            # Validate schema after fast-path init
            schema_valid, schema_errors = validate_schema(engine)

            # Self-healing: if validation fails, attempt to repair missing tables
            # before giving up. This handles edge cases like partial create_all()
            # where most tables were created but a few failed.
            if not schema_valid:
                schema_valid, schema_errors = _attempt_schema_repair(
                    engine, schema_errors
                )

            if not schema_valid:
                error_msg = (
                    "DATABASE SCHEMA INCONSISTENCY DETECTED after fast-path init!\n"
                    "Issues found:\n"
                    + "\n".join(f"  - {e}" for e in schema_errors)
                    + "\n\n"
                    "Automatic repair was attempted but could not resolve all issues.\n"
                    + SCHEMA_RECOVERY_GUIDANCE
                )
                logger.error(error_msg)
                raise RuntimeError(error_msg)

            logger.info("Database schema validated successfully")
            startup_status.set_phase("migrations", "Database initialization complete")
            return

        # === NORMAL PATH: Run pending Alembic migrations ===
        # For existing installations being upgraded
        startup_status.set_phase("migrations", "Running database migrations...")
        logger.info("Running database migrations...")

        schema_was_stamped = False

        try:
            with timeout_context(1800, "Database migrations"):
                if _walk_ok:
                    skipped = upgrade_skipping_duplicates(
                        revisions=_revision_parents(script_dir),
                        target=head_revision,
                        upgrade=lambda rev: command.upgrade(alembic_cfg, rev),
                        read_heads=lambda: _read_alembic_heads(engine),
                        write_heads=lambda heads: _write_alembic_heads(engine, heads),
                    )
                else:
                    command.upgrade(alembic_cfg, head_revision)
                    skipped = []

            # Kept off the word "schema": /health treats any startup error
            # naming it as a broken database, and these are not. The database
            # error itself is in the log line upgrade_skipping_duplicates wrote.
            for skip in skipped:
                startup_status.add_error(
                    f"Migration {skip.revision} was marked as applied without "
                    "completing because its change already existed; see the "
                    "backend log for the database error."
                )
            schema_was_stamped = bool(skipped)

            startup_status.migrations_completed = total_migrations
            startup_status.set_phase("migrations", "Database migrations complete")
            logger.info("Database migrations complete")
        except TimeoutError as timeout_error:
            logger.error(f"{timeout_error}")
            startup_status.add_error(str(timeout_error))
            startup_status.phase = "error"
            startup_status.message = "Database migrations timed out"
            raise RuntimeError(
                "Database migrations timed out after 30 minutes. "
                "Check database logs for locked tables or stuck queries."
            )
        except Exception as upgrade_error:
            # Recoverable: the Alembic revision graph is broken (common on
            # Unraid union filesystems where bind-mounted files are
            # transiently invisible), so no migration can be run one by one.
            _is_graph = not _walk_ok  # revision graph was already broken
            # With a readable graph a duplicate is recovered migration by
            # migration above; one that reaches here could not be pinned on a
            # single migration, and stamping to head would skip every
            # migration still to come, so it stops startup instead. Only a
            # broken graph, where nothing can be walked, still stamps.
            if _is_graph:
                logger.warning(
                    f"Migration failed ({upgrade_error}). Stamping to head..."
                )
                if _is_graph:
                    # Ensure all model-defined tables exist since individual
                    # migrations couldn't run.
                    try:
                        _import_all_models()
                        from app.core.database import Base as _Base

                        _Base.metadata.create_all(engine, checkfirst=True)
                    except Exception as create_err:
                        logger.warning(f"create_all fallback failed: {create_err}")
                try:
                    # Use direct SQL to stamp — Alembic's command.stamp()
                    # re-builds the revision graph which can fail on union
                    # filesystems (Unraid shfs) when files are invisible.
                    with engine.begin() as stamp_conn:
                        stamp_conn.execute(text(_ALEMBIC_VERSION_DDL))
                        stamp_conn.execute(text("DELETE FROM alembic_version"))
                        stamp_conn.execute(
                            text(
                                "INSERT INTO alembic_version (version_num) VALUES (:rev)"
                            ),
                            {"rev": head_revision},
                        )
                    schema_was_stamped = True
                    startup_status.migrations_completed = total_migrations
                    logger.info(f"Stamped database to {head_revision}")
                except Exception as stamp_error:
                    logger.warning(f"Could not stamp database: {stamp_error}")
                    startup_status.add_error(f"Migration stamp failed: {stamp_error}")
            else:
                startup_status.add_error(f"Migration failed: {upgrade_error}")
                raise

        # Validate schema after migrations
        startup_status.set_phase("migrations", "Validating database schema...")
        schema_valid, schema_errors = validate_schema(engine)

        # Self-healing: attempt repair before crashing
        if not schema_valid:
            schema_valid, schema_errors = _attempt_schema_repair(engine, schema_errors)

        if not schema_valid:
            error_msg = (
                "DATABASE SCHEMA INCONSISTENCY DETECTED!\n"
                "The database schema does not match the expected structure.\n\n"
                "Issues found:\n"
                + "\n".join(f"  - {e}" for e in schema_errors)
                + "\n\n"
                "Automatic repair was attempted but could not resolve all issues.\n"
                + SCHEMA_RECOVERY_GUIDANCE
            )
            logger.error(error_msg)

            if schema_was_stamped:
                logger.critical(
                    "CRITICAL: Schema stamped to head but validation failed. "
                    + SCHEMA_RECOVERY_GUIDANCE
                )

            raise RuntimeError(error_msg)
        else:
            logger.info("Database schema validated successfully")
    finally:
        # Always release the advisory lock, even on error
        try:
            lock_conn.execute(
                text("SELECT RELEASE_LOCK(:name)"), {"name": MIGRATION_LOCK_NAME}
            )
        except (OperationalError, DatabaseError):
            logger.debug("Could not release migration advisory lock", exc_info=True)
        try:
            lock_conn.close()
        except (OperationalError, DatabaseError):
            logger.debug("Could not close migration lock connection", exc_info=True)


def validate_security_configuration():
    """
    Validate security configuration on startup.
    Blocks startup in production if critical security settings are missing.
    """
    warnings = settings.validate_security_config()

    # SEC: Also validate CORS configuration
    cors_warnings = settings.validate_cors_config()
    warnings.extend(cors_warnings)

    # SEC: Block wildcard CORS with credentials — this combination is
    # explicitly insecure and browsers will reject it, but a misconfigured
    # reverse proxy could still be exploited.
    origins = (
        settings.ALLOWED_ORIGINS
        if isinstance(settings.ALLOWED_ORIGINS, list)
        else [settings.ALLOWED_ORIGINS]
    )
    if "*" in origins:
        warnings.append(
            "CRITICAL: ALLOWED_ORIGINS contains wildcard '*'. "
            "This is insecure with allow_credentials=True and MUST be fixed."
        )

    if warnings:
        logger.warning("=" * 60)
        logger.warning("SECURITY CONFIGURATION WARNINGS:")
        for warning in warnings:
            if "CRITICAL" in warning:
                logger.error(f"  {warning}")
            else:
                logger.warning(f"  {warning}")
        logger.warning("=" * 60)

        # SEC: Block startup in production AND staging when critical security
        # issues exist.  In development, only block if SECURITY_BLOCK_INSECURE_DEFAULTS
        # is explicitly True (it defaults to False, so a dev box with default
        # secrets is NOT self-protecting — set the flag to opt in).
        critical_warnings = [w for w in warnings if "CRITICAL" in w]

        # A dropped variable and a deliberate default look identical once
        # pydantic has applied defaults, so a blocked boot otherwise reports
        # the effective value and never the reason. Name which of these
        # settings actually reached the process before raising.
        if critical_warnings:
            for line in env_presence_report(critical_warnings, settings):
                logger.error(line)

        if critical_warnings and settings.ENVIRONMENT in ("production", "staging"):
            raise RuntimeError(
                "SECURITY FAILURE: Cannot start in "
                f"{settings.ENVIRONMENT} with insecure defaults. "
                f"{len(critical_warnings)} critical issue(s) found. "
                "Set required environment variables before deploying."
            )
        elif critical_warnings and settings.SECURITY_BLOCK_INSECURE_DEFAULTS:
            # Block even in development when the flag is set — this catches
            # misconfigured environments that accidentally start with defaults.
            raise RuntimeError(
                "SECURITY FAILURE: SECURITY_BLOCK_INSECURE_DEFAULTS is True but "
                f"{len(critical_warnings)} critical issue(s) found. "
                "Set required environment variables or set "
                "SECURITY_BLOCK_INSECURE_DEFAULTS=False for local development."
            )


async def connect_redis_at_startup() -> None:
    """Connect the shared cache, honouring ``REDIS_REQUIRED``.

    With ``REDIS_REQUIRED`` false, an unreachable Redis is logged and startup
    continues in degraded mode: caching off, rate limiting per process. With it
    true, the failure propagates so the backend refuses to start — a managed
    Redis with a wrong port, CA or access key would otherwise leave that
    degraded mode in place indefinitely, with nothing but a log line to say so.
    """
    try:
        logger.info("Connecting to Redis...")
        await cache_manager.connect()
    except Exception as e:
        if settings.REDIS_REQUIRED:
            logger.error(
                "Redis connection failed and REDIS_REQUIRED is true - "
                "refusing to start: {}",
                e,
            )
            raise
        logger.warning("Redis connection failed: {}", e)
        return
    if cache_manager.is_connected:
        logger.info("✓ Redis connected")
    else:
        logger.warning(
            "Redis unavailable - running in degraded mode (caching disabled)"
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Lifespan context manager for startup and shutdown events
    """
    # Startup
    import os as _os

    _worker_pid = _os.getpid()
    logger.info(f"Starting The Logbook Backend (worker PID {_worker_pid})...")
    logger.info(f"Environment: {settings.ENVIRONMENT}")
    logger.info(f"Version: {settings.VERSION}")

    # Validate security configuration first
    startup_status.set_phase(
        "security",
        "Validating security configuration...",
        "Checking encryption keys, secrets, and security settings to ensure safe operation.",
    )
    validate_security_configuration()

    register_notification_push()

    # Connect to database
    startup_status.set_phase(
        "database",
        "Connecting to database...",
        "Establishing connection to MySQL database. This may take up to 2 minutes if MySQL is still initializing.",
    )
    logger.info("Connecting to database...")
    await database_manager.connect()
    logger.info("Database connected")

    # Preflight environment check before migrations
    startup_status.set_phase(
        "preflight",
        "Running preflight checks...",
        "Verifying environment configuration and system requirements before database setup.",
    )
    logger.info("Running preflight environment checks...")

    # Check critical environment variables
    _insecure = ("INSECURE_DEFAULT", "CHANGE_ME", "change_me")
    preflight_warnings = []
    if not settings.SECRET_KEY or any(p in settings.SECRET_KEY for p in _insecure):
        preflight_warnings.append("SECRET_KEY is not set or uses an insecure value")
    if not settings.ENCRYPTION_KEY or any(
        p in settings.ENCRYPTION_KEY for p in _insecure
    ):
        preflight_warnings.append("ENCRYPTION_KEY is not set or uses an insecure value")

    if preflight_warnings and settings.ENVIRONMENT == "production":
        for warning in preflight_warnings:
            logger.warning(f"⚠ Preflight: {warning}")

    logger.info("✓ Preflight checks complete")

    # Run migrations to ensure tables exist
    startup_status.set_phase(
        "migrations",
        "Setting up database tables...",
        "Preparing to run database migrations. This ensures your database schema is up to date.",
    )
    run_migrations()

    # After migrations complete, parallelize independent operations for faster startup
    startup_status.set_phase(
        "services",
        "Initializing services...",
        "Connecting to Redis, initializing GeoIP, and validating database in parallel.",
    )
    logger.info(
        f"Starting parallel service initialization (worker PID {_worker_pid})..."
    )

    import asyncio

    async def initialize_geoip():
        """Initialize GeoIP service"""
        try:
            if settings.GEOIP_ENABLED:
                from app.core.geoip import init_geoip_service

                blocked_countries = settings.get_blocked_countries_set()
                init_geoip_service(
                    geoip_db_path=settings.GEOIP_DATABASE_PATH,
                    blocked_countries=blocked_countries,
                    enabled=True,
                    fail_closed=settings.GEOIP_FAIL_CLOSED,
                )

                # Overlay dynamic country rules managed via the
                # /ip-security/blocked-countries API so admin changes are the
                # source of truth over the config defaults and survive restarts.
                try:
                    from app.core.database import async_session_factory
                    from app.services.ip_security_service import ip_security_service

                    async with async_session_factory() as db:
                        blocked_countries = (
                            await ip_security_service.sync_blocked_countries_to_geoip(
                                db
                            )
                        )
                except Exception as e:
                    logger.warning(f"Could not load dynamic country block rules: {e}")

                # Behind a reverse proxy, every request's peer is the proxy, so
                # without TRUSTED_PROXY_IPS the middleware sees only the proxy's
                # (private) IP and geo-blocking/allowlisting silently do nothing.
                if (
                    settings.ENVIRONMENT
                    in (
                        "production",
                        "staging",
                    )
                    and not settings.get_trusted_proxy_ips()
                ):
                    logger.warning(
                        "GEOIP_ENABLED is true but TRUSTED_PROXY_IPS is empty. "
                        "Behind a reverse proxy every request appears to originate "
                        "from the proxy's private IP, so geo-blocking and IP "
                        "allowlisting will NOT see real client IPs and are "
                        "effectively disabled. Set TRUSTED_PROXY_IPS to your "
                        "proxy's IP(s)."
                    )

                logger.info(
                    f"✓ GeoIP service initialized. Blocked countries: {blocked_countries or 'none'}"
                )
            else:
                logger.info("GeoIP service disabled")
        except Exception as e:
            logger.warning(f"GeoIP initialization failed: {e}")

    async def validate_database():
        """Validate database schema and enums"""
        try:
            logger.info("Validating database enum consistency...")
            from app.core.database import async_session_factory
            from app.utils.enum_normalization import normalize_legacy_enum_case
            from app.utils.startup_validators import run_startup_validations

            async with async_session_factory() as db:
                # Self-heal legacy UPPERCASE enum columns before validating. This
                # deployment stamps Alembic to head and skips migrations, so the
                # accompanying migration never runs on an existing DB — this is the
                # only path that reaches an already-created schema.
                await normalize_legacy_enum_case(db)
                # Run validations in non-strict mode (log warnings but don't block startup)
                await run_startup_validations(db, strict=False)
            logger.info("✓ Database validations complete")
        except Exception as e:
            logger.warning(f"Could not run startup validations: {e}")
            startup_status.add_error(f"Startup validation error: {str(e)}")

    # Run Redis, GeoIP, and validations in parallel. return_exceptions keeps
    # one task's failure from cancelling the others mid-flight; the Redis
    # result is then checked, because with REDIS_REQUIRED set its failure is
    # meant to stop startup rather than be collected and dropped.
    startup_results = await asyncio.gather(
        connect_redis_at_startup(),
        initialize_geoip(),
        validate_database(),
        return_exceptions=True,
    )
    redis_result: BaseException | None = startup_results[0]
    if isinstance(redis_result, BaseException):
        raise redis_result

    logger.info(
        f"✓ Parallel service initialization complete (worker PID {_worker_pid})"
    )

    # Start WebSocket pub/sub listener (after Redis is connected)
    from app.core.websocket_manager import ws_manager

    await ws_manager.start_listener()

    # Start GeoIP invalidation listener so country-block changes made on any
    # worker propagate to every worker (after Redis is connected).
    from app.core.geoip_sync import geoip_invalidation_listener

    await geoip_invalidation_listener.start()

    # Apply the email link domain an IT administrator saved in the app before
    # the scheduled loops below start sending, then keep it in step with
    # changes made on other workers.
    from app.core.link_domain_sync import link_domain_listener, refresh_link_domain

    try:
        await refresh_link_domain()
    except Exception as e:
        # Pre-onboarding or a database that is not ready: emails keep the
        # deployment's own address, and the listener retries.
        logger.warning(f"Could not load the saved email link domain: {e}")
    await link_domain_listener.start()

    # Helper: use Redis SETNX to ensure a background task runs on only one worker.
    # Returns True if this worker should run the task.
    async def _try_claim_background_task(task_name: str, ttl: int = 300) -> bool:
        """Claim a one-time background task using Redis SETNX. Returns True if claimed."""
        try:
            if cache_manager.is_connected and cache_manager.redis_client:
                from app.core.background_claim import claim_key

                key = claim_key(task_name)
                claimed = await cache_manager.redis_client.set(
                    key, str(_worker_pid), nx=True, ex=ttl
                )
                return bool(claimed)
        except Exception:
            pass
        # If Redis is unavailable, fall back to running on all workers
        return True

    async def _renew_background_task_claim(task_name: str, ttl: int) -> bool:
        """Extend this worker's claim; False means it no longer holds it.

        The renewal is a compare-and-swap against the stored PID rather than a
        plain ``SET``, because a plain SET silently takes the claim back from
        whichever worker owns it now — see app/core/background_claim.py for the
        trace. A caller that gets False must stop the work it thought it owned.

        An unreachable Redis returns True, matching the fail-open posture of
        `_try_claim_background_task` directly above: with no Redis there is no
        coordination to be had either way, and stopping instead would silence
        every scheduled notification on every worker during a Redis blip —
        strictly worse than the duplicate sends it would avoid.
        """
        from app.core.background_claim import renew_claim

        if not (cache_manager.is_connected and cache_manager.redis_client):
            return True
        try:
            return await renew_claim(
                cache_manager.redis_client, task_name, str(_worker_pid), ttl
            )
        except Exception as e:
            logger.warning(
                f"Could not renew the '{task_name}' claim (worker PID "
                f"{_worker_pid}): {e}. Continuing — see _renew_background_task_claim."
            )
            return True

    # Defer audit log verification to background (only in production, don't block startup)
    if settings.ENVIRONMENT == "production":

        async def verify_audit_logs_background():
            """Verify audit log integrity in background, rehash if needed"""
            try:
                await asyncio.sleep(5)  # Give server time to fully start
                if not await _try_claim_background_task("audit_log_verification"):
                    logger.debug(
                        f"Audit log verification skipped (worker PID {_worker_pid}) "
                        "- another worker is handling it"
                    )
                    return
                logger.info(
                    f"Starting background audit log verification (worker PID {_worker_pid})..."
                )
                from app.core.audit import (
                    audit_logger,
                    seal_audit_chain,
                    verify_audit_log_integrity,
                )
                from app.core.database import async_session_factory

                # Rows committed before the last shutdown may never have been
                # sealed; seal them so this check covers them. A failure here
                # must not cost the integrity check, which still runs over
                # whatever is sealed.
                try:
                    await seal_audit_chain()
                except Exception as e:
                    logger.warning(f"Could not seal pending audit rows: {e}")
                async with async_session_factory() as db:
                    integrity_result = await verify_audit_log_integrity(db)
                    if integrity_result["verified"]:
                        logger.info(
                            f"✓ Audit log integrity verified ({integrity_result['total_checked']} entries)"
                        )
                    else:
                        error_count = len(integrity_result.get("errors", []))
                        logger.warning(
                            f"Audit log hash mismatches detected ({error_count} entries) — rehashing chain..."
                        )
                        rehashed = await audit_logger.rehash_chain(db)
                        await db.commit()
                        if rehashed > 0:
                            logger.info(
                                f"✓ Rehashed {rehashed} audit log entries, chain is now consistent"
                            )
                        else:
                            logger.critical(
                                f"⚠ AUDIT LOG INTEGRITY FAILURE: {error_count} issues could not be resolved!"
                            )
            except Exception as e:
                logger.warning(f"Could not verify audit log integrity: {e}")

        # Start audit verification in background (don't await)
        asyncio.create_task(verify_audit_logs_background())

    # Backfill FormIntegrations for existing pipeline stages (background, non-blocking)
    async def backfill_pipeline_form_integrations():
        """Create missing MEMBERSHIP_INTEREST FormIntegrations for pipeline stages
        that reference a form_id in their config but have no corresponding integration.
        """
        try:
            await asyncio.sleep(3)  # Let the server finish starting
            if not await _try_claim_background_task("pipeline_backfill"):
                logger.debug(
                    f"Pipeline backfill skipped (worker PID {_worker_pid}) "
                    "- another worker is handling it"
                )
                return
            from app.core.database import async_session_factory
            from app.models.membership_pipeline import (
                MembershipPipeline,
                MembershipPipelineStep,
            )
            from app.services.membership_pipeline_service import (
                MembershipPipelineService,
            )

            async with async_session_factory() as db:
                from sqlalchemy import select as sa_select

                result = await db.execute(
                    sa_select(
                        MembershipPipelineStep.config,
                        MembershipPipeline.organization_id,
                    ).join(
                        MembershipPipeline,
                        MembershipPipelineStep.pipeline_id == MembershipPipeline.id,
                    )
                )
                rows = result.all()

                service = MembershipPipelineService(db)
                created = 0
                for config, org_id in rows:
                    if not isinstance(config, dict):
                        continue
                    form_id = config.get("form_id")
                    if not form_id:
                        continue
                    try:
                        await service._ensure_membership_form_integration(
                            form_id, org_id
                        )
                        created += 1
                    except Exception as step_err:
                        logger.warning(
                            f"Backfill: could not create integration for "
                            f"form {form_id}: {step_err}"
                        )

                if created > 0:
                    logger.info(
                        f"✓ Backfill: checked {created} pipeline stage(s) for "
                        "missing FormIntegrations"
                    )
        except Exception as e:
            logger.warning(f"Pipeline form integration backfill failed: {e}")

    asyncio.create_task(backfill_pipeline_form_integrations())

    # Start in-process scheduled email processor (avoids need for external cron)
    _scheduler_task: asyncio.Task | None = None  # type: ignore[type-arg]

    async def _scheduled_email_loop():
        """Background loop that processes due scheduled emails every 60 seconds."""
        interval = 60  # Check every minute for responsive delivery
        claim_ttl = interval + 60  # Redis claim TTL
        await asyncio.sleep(10)  # Let the server finish starting
        # Outer loop: a worker that loses the claim returns here and waits for
        # it again rather than exiting. Exiting would leave the deployment with
        # no email processor at all once the winner dies, which is a worse
        # failure than the duplicate-processing this guard exists to stop.
        while True:
            # Retry claiming periodically — a previous worker may have died
            # leaving a stale Redis key that hasn't expired yet.
            while not await _try_claim_background_task(
                "scheduled_email_loop", ttl=claim_ttl
            ):
                logger.debug(
                    f"Scheduled email loop waiting for claim (worker PID {_worker_pid}) "
                    f"- another worker may be handling it, retrying in {interval}s"
                )
                await asyncio.sleep(interval)
            logger.info(f"Scheduled email processor started (worker PID {_worker_pid})")
            await _run_scheduled_email_cycles(interval, claim_ttl)

    async def _run_scheduled_email_cycles(interval: int, claim_ttl: int) -> None:
        """Process due emails until this worker stops owning the claim.

        Returns when the claim is gone, which sends the caller back to waiting
        for it. Split out from the loop above so that standing down is a plain
        ``return`` rather than a flag threaded through two nested loops.
        """
        while True:
            try:
                from app.core.database import async_session_factory
                from app.services.scheduled_tasks import run_scheduled_emails

                async with async_session_factory() as db:
                    result = await run_scheduled_emails(db)
                    processed = result.get("total_processed", 0)
                    if processed > 0:
                        logger.info(
                            f"Scheduled email loop: processed {processed} "
                            f"(sent={result.get('sent', 0)}, failed={result.get('failed', 0)})"
                        )
            except Exception as e:
                logger.error(f"Scheduled email loop error: {e}")
            # Extend the claim only while it is still ours. A plain SET here
            # takes it back from whichever worker holds it now, which seats a
            # second processor permanently.
            if not await _renew_background_task_claim(
                "scheduled_email_loop", claim_ttl
            ):
                logger.warning(
                    f"Scheduled email processor standing down (worker PID "
                    f"{_worker_pid}): the claim is no longer ours. Another "
                    "worker has it; waiting to reacquire."
                )
                return
            await asyncio.sleep(interval)

    _scheduler_task = asyncio.create_task(_scheduled_email_loop())

    # Background scheduled task runner — replaces the need for external cron.
    # Groups tasks by interval and runs them in a single loop per worker.
    _cron_task: asyncio.Task | None = None  # type: ignore[type-arg]

    async def _scheduled_task_loop():
        """Background loop that runs periodic tasks (shift reminders, event
        reminders, etc.) so they work out-of-the-box without external cron."""
        from app.core.database import async_session_factory
        from app.services.scheduled_task_timetable import (
            apply_recorded_days,
            build_timetable,
            department_timezone,
            rebase_timetable,
        )
        from app.services.scheduled_tasks import (
            SCHEDULE,
            TASK_INTERVALS_SECONDS,
            TASK_RUNNERS,
        )
        from app.utils.org_timezone import DEFAULT_SCHEDULING_TIMEZONE

        check_interval = 60  # Wake up every 60 seconds to see what's due
        claim_ttl = check_interval + 120
        await asyncio.sleep(30)  # Let server fully start

        # Built from TASK_INTERVALS_SECONDS (the single source of truth in
        # scheduled_tasks.py) so the loop runs every registered task and can't
        # silently drift out of sync with TASK_RUNNERS. A daily, weekly or
        # monthly task runs at its SCHEDULE cron time on the department's
        # clock; the rest keep their interval (scheduled_task_timetable).
        async with async_session_factory() as db:
            tz = await department_timezone(db, ZoneInfo(DEFAULT_SCHEDULING_TIMEZONE))
        task_schedule = build_timetable(
            TASK_INTERVALS_SECONDS, SCHEDULE, datetime.now(tz)
        )

        # Outer loop: a worker that loses the claim comes back here and waits
        # for it rather than exiting, so the deployment still has a runner once
        # the winner dies. `task_schedule` is kept across the wait on purpose —
        # its intervals are on `time.monotonic()`, which stays valid, and
        # rebuilding it would make every interval task due at once all over
        # again. Its set-time tasks are rebased when the claim is won.
        while True:
            while not await _try_claim_background_task(
                "scheduled_task_loop", ttl=claim_ttl
            ):
                logger.debug(
                    f"Scheduled task loop waiting for claim "
                    f"(worker PID {_worker_pid})"
                )
                await asyncio.sleep(check_interval)

            logger.info(f"Scheduled task runner started " f"(worker PID {_worker_pid})")
            # A standby worker's timetable dates from when it started; slots
            # that passed while another worker held the claim are not owed.
            async with async_session_factory() as db:
                tz = await department_timezone(db, tz)
            rebase_timetable(task_schedule, datetime.now(tz))
            apply_recorded_days(
                task_schedule,
                await _recorded_task_days(
                    [e.name for e in task_schedule if e.set_time is not None]
                ),
            )
            tz = await _run_scheduled_task_cycles(
                task_schedule, TASK_RUNNERS, check_interval, claim_ttl, tz
            )

    async def _recorded_task_days(task_names: list[str]) -> dict[str, date]:
        """The day each set-time task last covered, as far as Redis knows.

        Without an answer every task passed today is caught up, as it was
        before the days were recorded: a repeated reminder is a nuisance, and
        one never sent is not.
        """
        from app.core.background_claim import read_last_run_days

        if not (cache_manager.is_connected and cache_manager.redis_client):
            return {}
        try:
            return await read_last_run_days(cache_manager.redis_client, task_names)
        except Exception as e:
            logger.warning(f"Could not read when scheduled tasks last ran: {e}")
            return {}

    async def _record_task_day(task_name: str, day: date) -> None:
        from app.core.background_claim import record_last_run_day

        if not (cache_manager.is_connected and cache_manager.redis_client):
            return
        try:
            await record_last_run_day(cache_manager.redis_client, task_name, day)
        except Exception as e:
            logger.warning(f"Could not record that '{task_name}' ran: {e}")

    async def _run_scheduled_task_cycles(
        task_schedule: list,
        task_runners: dict,
        check_interval: int,
        claim_ttl: int,
        tz: ZoneInfo,
    ) -> ZoneInfo:
        """Run due tasks until this worker stops owning the claim.

        Returns on claim loss, which sends the caller back to waiting for it,
        with the department's timezone as last read.
        """
        from app.core.background_claim import claim_kept_alive
        from app.core.database import async_session_factory
        from app.services.scheduled_task_timetable import department_timezone
        from app.services.scheduled_tasks import (
            result_activity_total,
            result_reports_error,
        )

        while True:
            # Read each pass, so a timezone changed in settings moves the set
            # times without a restart.
            async with async_session_factory() as db:
                tz = await department_timezone(db, tz)
            now = time.monotonic()
            now_local = datetime.now(tz)
            for entry in task_schedule:
                task_name = entry.name

                if not entry.is_due(now, now_local):
                    continue

                runner = task_runners.get(task_name)
                if not runner:
                    continue

                finished = False
                try:
                    async with (
                        claim_kept_alive(
                            lambda: _renew_background_task_claim(
                                "scheduled_task_loop", claim_ttl
                            ),
                            claim_ttl / 3,
                        ),
                        async_session_factory() as db,
                    ):
                        result = await runner(db)
                        log_msg = (
                            f"Scheduled task '{task_name}' completed: " f"{result}"
                        )
                        # Only log if something happened
                        if result_activity_total(result) > 0:
                            logger.info(log_msg)
                    finished = not result_reports_error(result)
                except Exception as e:
                    logger.error(f"Scheduled task '{task_name}' failed: {e}")

                entry.mark_run(now, now_local)
                # After the run, so one cut short by a shutdown is caught up,
                # and only a clean one: a restart after a failed run gives the
                # task its other chance that day.
                if finished and entry.last_slot_day is not None:
                    await _record_task_day(task_name, entry.last_slot_day)

                # Many tasks can be due on one pass (the first after startup,
                # or a busy morning). Renew inside the batch: the full set can
                # outlast the TTL and let a second worker in if we only renew
                # after all tasks finish.
                if not await _renew_background_task_claim(
                    "scheduled_task_loop", claim_ttl
                ):
                    logger.warning(
                        f"Scheduled task runner standing down mid-batch "
                        f"(worker PID {_worker_pid}) after '{task_name}': the "
                        "claim is no longer ours. Another worker has it."
                    )
                    return tz

            if not await _renew_background_task_claim("scheduled_task_loop", claim_ttl):
                logger.warning(
                    f"Scheduled task runner standing down (worker PID "
                    f"{_worker_pid}): the claim is no longer ours. Another "
                    "worker has it; waiting to reacquire."
                )
                return tz
            await asyncio.sleep(check_interval)

    _cron_task = asyncio.create_task(_scheduled_task_loop())

    # Mark server as ready
    startup_status.set_ready()
    logger.info(f"Server started on port {settings.PORT} (worker PID {_worker_pid})")
    logger.info(f"API Documentation: http://localhost:{settings.PORT}/docs")
    logger.info(f"Health Check: http://localhost:{settings.PORT}/health")

    # The MCP session manager is created per lifespan rather than once at
    # import: the SDK allows run() once per instance, and the test-suite
    # enters this lifespan more than once in a process. The endpoint reads
    # it from app.state on every request.
    mcp_session_manager = create_mcp_session_manager(mcp_server)
    app.state.mcp_session_manager = mcp_session_manager
    try:
        async with mcp_session_manager.run():
            yield
    finally:
        app.state.mcp_session_manager = None

    # Shutdown
    logger.info(f"Shutting down gracefully (worker PID {_worker_pid})...")
    for _task in (_scheduler_task, _cron_task):
        if _task and not _task.done():
            _task.cancel()
            try:
                await _task
            except asyncio.CancelledError:
                pass
    # Release our own Redis claims so the next worker starts immediately
    # instead of waiting out the TTL. Ownership-checked for the same reason
    # renewal is: an unconditional DEL frees a claim a *live* sibling worker is
    # still running under, and several workers then race to replace it. This
    # worker drops only what it holds.
    if cache_manager.is_connected and cache_manager.redis_client:
        from app.core.background_claim import release_claim

        for _claim in ("scheduled_email_loop", "scheduled_task_loop"):
            try:
                await release_claim(
                    cache_manager.redis_client, _claim, str(_worker_pid)
                )
            except Exception as e:
                logger.debug(f"Could not release the '{_claim}' claim: {e}")
    await ws_manager.stop_listener()
    await geoip_invalidation_listener.stop()
    await link_domain_listener.stop()
    # Pushes queued by requests that have already answered. Bounded well inside
    # Docker's default 10s stop grace period; whatever is left is dropped, which
    # push has always been allowed to do — the notification itself is stored.
    from app.services.push_dispatch import wait_for_queued_pushes

    await wait_for_queued_pushes(timeout=5)
    await database_manager.disconnect()
    await cache_manager.disconnect()
    logger.info("Shutdown complete")


# Create FastAPI application
app = FastAPI(
    title=settings.APP_NAME,
    description="A highly flexible, secure, and modular intranet platform",
    version=settings.VERSION,
    docs_url="/docs" if settings.ENABLE_DOCS else None,
    redoc_url="/redoc" if settings.ENABLE_DOCS else None,
    openapi_url="/openapi.json" if settings.ENABLE_DOCS else None,
    lifespan=lifespan,
    redirect_slashes=False,
)

# Attach rate limiter to application
app.state.limiter = limiter


def _rate_limit_handler_with_code(request: Request, exc: Exception):
    """slowapi's stock handler, plus the support code and a `detail` body.

    The stock handler answers with ``{"error": ...}``, which the frontend's
    `toAppError()` does not read — members saw a bare status text. Using
    ``detail`` matches every other error response, and ``code`` gives IT a
    stable reference (LB-SYS-003).

    Starlette types every handler as taking ``Exception``; it is registered for
    ``RateLimitExceeded`` only, so anything else is re-raised untouched.
    """
    if not isinstance(exc, RateLimitExceeded):
        raise exc
    response = JSONResponse(
        {
            "detail": f"Rate limit exceeded: {exc.detail}",
            "code": ErrorCode.SYS_RATE_LIMITED.value,
        },
        status_code=429,
    )
    view_rate_limit = getattr(request.state, "view_rate_limit", None)
    if view_rate_limit is not None:
        response = request.app.state.limiter._inject_headers(response, view_rate_limit)
    return response


app.add_exception_handler(RateLimitExceeded, _rate_limit_handler_with_code)


# Custom validation error handler — returns user-friendly messages
# without leaking internal schema/field details.
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse as _JSONResponse

# Pydantic v2 prefixes a validator's own text with this before reporting it.
_PYDANTIC_VALUE_ERROR_PREFIX = "Value error, "


@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError):
    """
    Replace Pydantic's default verbose validation errors with concise,
    user-friendly messages that enumerate only the field name and the
    human-readable constraint that was violated.
    """
    errors: list[dict[str, str]] = []
    for err in exc.errors():
        loc_parts = [str(p) for p in err.get("loc", []) if p != "body"]
        field = ".".join(loc_parts) if loc_parts else "request"
        err_type = err.get("type", "")

        # Build a short, safe message
        if "literal_error" in err_type:
            ctx = err.get("ctx", {})
            expected = ctx.get("expected", "")
            msg = (
                f"Invalid value. Expected one of: {expected}"
                if expected
                else "Invalid value."
            )
        elif "missing" in err_type:
            msg = "This field is required."
        elif "string_too_short" in err_type:
            # A minimum of one only means "not blank", which the forms word for
            # themselves; a longer one has to be said, or a short answer is
            # told it is blank.
            minimum = err.get("ctx", {}).get("min_length", 1)
            msg = (
                f"Enter at least {minimum} characters."
                if minimum > 1
                else "Value is too short."
            )
        elif "string_too_long" in err_type:
            msg = "Value is too long."
        elif "greater_than_equal" in err_type or "less_than_equal" in err_type:
            msg = "Value is out of the allowed range."
        elif "uuid" in err_type:
            msg = "Invalid ID format."
        elif "date" in err_type or "datetime" in err_type:
            msg = "Invalid date format."
        elif "int" in err_type or "float" in err_type or "decimal" in err_type:
            msg = "Expected a number."
        elif "bool" in err_type:
            msg = "Expected true or false."
        elif err_type == "value_error":
            # This is one of our own @field_validator / @model_validator
            # messages, written for the person on the screen and naming what
            # the field would have accepted. Flattening every one of them to
            # "Invalid value." is what left the email template editor
            # reporting "header_accent: Invalid value. layout: Invalid value."
            # — two fields rejected, and nothing on screen or in the response
            # saying which values were legal.
            #
            # Put through the same filter the service layer's errors go
            # through: a validator may raise a ValueError carrying whatever a
            # library put in it, and this response is unauthenticated-reachable
            # on some routes. An unsafe or overlong message degrades to the
            # old wording rather than to the generic system error, which would
            # read as a server fault for what is a bad field.
            detail = str(err.get("msg", ""))
            if detail.startswith(_PYDANTIC_VALUE_ERROR_PREFIX):
                detail = detail[len(_PYDANTIC_VALUE_ERROR_PREFIX) :]
            msg = sanitize_error_message(detail.strip(), "Invalid value.")
        else:
            msg = "Invalid value."

        errors.append({"field": field, "message": msg})

    return _JSONResponse(
        status_code=422,
        content={"detail": errors, "code": ErrorCode.VALIDATION_FAILED.value},
    )


# ============================================
# OpenAPI schema corrections
# ============================================


def _custom_openapi() -> dict:
    """Make the published schema describe what the app actually returns.

    FastAPI generates every 422 against its own ``ValidationError`` model
    (``loc``/``msg``/``type``, all required), but the handler above replaces
    that body with ``{"detail": [{"field", "message"}]}``. The published
    contract therefore described a shape no endpoint has ever returned —
    anyone generating a client from /openapi.json got the wrong type for the
    single most common error response. That divergence was not theoretical:
    the frontend's ``toAppError()`` read ``loc``/``msg`` per the documented
    contract, found neither, and rendered every field error in every 422 as a
    bare "Invalid value" with no field name and no reason.

    Rewriting the two component schemas fixes it for every route at once,
    which is the only tractable option: the alternative is a per-route
    ``responses=`` override on several hundred endpoints.
    """
    if app.openapi_schema:
        return app.openapi_schema

    schema = get_openapi(
        title=app.title,
        version=app.version,
        description=app.description,
        routes=app.routes,
    )

    components = schema.setdefault("components", {}).setdefault("schemas", {})

    # The per-field entry the handler emits.
    components["ValidationError"] = {
        "title": "ValidationError",
        "type": "object",
        "required": ["field", "message"],
        "properties": {
            "field": {
                "title": "Field",
                "type": "string",
                "description": (
                    "Dotted path to the offending field, or 'request' when the "
                    "error is not attributable to one."
                ),
            },
            "message": {
                "title": "Message",
                "type": "string",
                "description": "Human-readable description of the constraint violated.",
            },
        },
    }
    components["HTTPValidationError"] = {
        "title": "HTTPValidationError",
        "type": "object",
        "properties": {
            "detail": {
                "title": "Detail",
                "type": "array",
                "items": {"$ref": "#/components/schemas/ValidationError"},
            },
            "code": {
                "title": "Code",
                "type": "string",
                "description": (
                    "Stable support code (see docs/ERROR_CODES.md and "
                    "GET /api/v1/errors/codes). Every error response "
                    "carries one; validation failures are LB-VAL-001."
                ),
            },
        },
    }

    app.openapi_schema = schema
    return app.openapi_schema


app.openapi = _custom_openapi  # type: ignore[method-assign]


# ============================================
# Middleware
# ============================================


# Security Headers Middleware (add first so it wraps all responses)
from app.core.security_middleware import (
    IPBlockingMiddleware,
    IPLoggingMiddleware,
    RequestSizeLimitMiddleware,
    SecurityHeadersMiddleware,
    SecurityMonitoringMiddleware,
)

app.add_middleware(SecurityHeadersMiddleware)

# Host-header allowlist: reject requests whose Host isn't in the configured
# allowlist so Host-derived values (request.base_url used for emailed ballot
# links, OAuth callback fallbacks, etc.) can't be poisoned by a spoofed Host.
# Only enabled in production/staging or when TRUSTED_HOSTS is set explicitly, so
# local development (which hits arbitrary hosts/IPs) is unaffected. A "*" result
# means no concrete host could be derived — skip rather than lock everything out.
_trusted_hosts = settings.get_trusted_hosts()
if "*" not in _trusted_hosts and (
    settings.ENVIRONMENT in ("production", "staging") or settings.TRUSTED_HOSTS
):
    from starlette.middleware.trustedhost import TrustedHostMiddleware

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=_trusted_hosts)
    logger.info(f"TrustedHostMiddleware enabled. Allowed hosts: {_trusted_hosts}")

# Security Monitoring Middleware (intrusion detection, session hijacking, data exfiltration)
if settings.ENVIRONMENT == "production":
    app.add_middleware(SecurityMonitoringMiddleware)

# IP Blocking Middleware (geo-blocking and IP blocklist)
if settings.GEOIP_ENABLED:
    app.add_middleware(IPBlockingMiddleware, enabled=True, log_blocked_attempts=True)

# IP Logging Middleware (logs all requests with geo info)
if settings.IP_LOGGING_ENABLED:
    app.add_middleware(IPLoggingMiddleware)

# CORS - Restrict methods and headers for security
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "X-Requested-With",
        "X-Captcha-Token",
        "X-CSRF-Token",
        "X-Session-ID",
        "Idempotency-Key",
        "Accept",
        "Origin",
    ],
    expose_headers=["X-Request-ID", "X-CSRF-Token", "X-Delete-Outcome"],
)

# Compression
app.add_middleware(GZipMiddleware, minimum_size=1000)

# Request body size ceiling — added last so it is the OUTERMOST middleware and
# rejects oversized bodies before any inner layer buffers them (memory DoS).
app.add_middleware(
    RequestSizeLimitMiddleware, max_body_size=settings.MAX_REQUEST_BODY_SIZE
)


# ============================================
# Global Exception Handler
# ============================================

BACKEND_TROUBLESHOOTING_STEPS = [
    "This error has been automatically logged",
    "Check the Error Monitoring page for details",
    "Contact your system administrator if the issue persists",
]


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler_with_logging(
    request: Request, exc: StarletteHTTPException
):
    """
    Persist server-side HTTP failures (5xx) to the error_logs table, then hand
    off to FastAPI's default handler so the response body is unchanged.

    The unhandled-exception handler below never sees most server errors: the
    established endpoint pattern is ``except Exception as e: raise
    HTTPException(500, safe_error_detail(e))``, which converts the failure into
    an HTTPException that Starlette handles as a normal response. Without this
    handler those 500s reach the user as a toast and are visible nowhere else,
    which is exactly the case an administrator needs to see.

    Client errors (4xx) are deliberately not persisted here — a 404 or a 422 is
    routine traffic, and logging every one would bury real failures. The few
    that matter to an administrator (403s, which usually mean a role is
    misconfigured) are reported from the client instead, where the page the
    member was on is also known.

    A 5xx therefore produces two rows: this one, carrying the traceback and the
    endpoint, and a client-side API_SERVER_ERROR carrying the member and the
    page. They are distinguished on the Error Monitoring page by Source.
    """
    if exc.status_code >= 500:
        detail = str(exc.detail) if exc.detail else f"HTTP {exc.status_code}"
        await persist_error_log(
            request=request,
            error_type=build_error_type(f"HTTP_{exc.status_code}"),
            error_message=detail,
            user_message=(
                "The server could not complete this request "
                f"(HTTP {exc.status_code})."
            ),
            troubleshooting_steps=BACKEND_TROUBLESHOOTING_STEPS,
            exc=exc,
        )
        logger.error(
            f"HTTP {exc.status_code} on {request.method} "
            f"{request.url.path}: {detail}"
        )

    # Same behavior as FastAPI's default handler, plus the support `code`
    # field (a curated CodedHTTPException code, else LB-API-<status>) so
    # every error a member can quote to IT is identifiable.
    headers = getattr(exc, "headers", None)
    if not is_body_allowed_for_status_code(exc.status_code):
        return Response(status_code=exc.status_code, headers=headers)
    return JSONResponse(
        {"detail": exc.detail, "code": resolve_error_code(exc)},
        status_code=exc.status_code,
        headers=headers,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """
    Catch unhandled backend exceptions and log them to the error_logs table
    so they appear on the Error Monitoring page.
    """
    error_type = type(exc).__name__
    # The request's id (RequestIDMiddleware), returned as `reference` so the
    # member can quote it: the code says what kind of error it was, the
    # reference which one. It is on this log line, on the Error Monitoring
    # entry and, as request_id, on every JSON log line of the request.
    reference = request_id_ctx.get()

    await persist_error_log(
        request=request,
        error_type=build_error_type(error_type),
        error_message=str(exc),
        user_message=f"An internal server error occurred: {error_type}",
        troubleshooting_steps=BACKEND_TROUBLESHOOTING_STEPS,
        exc=exc,
        extra_context={"reference": reference},
    )

    logger.exception(
        "Unhandled {} on {} {} (reference {}): {}",
        error_type,
        request.method,
        request.url.path,
        reference,
        exc,
    )

    content = {
        "detail": "Internal server error",
        "code": ErrorCode.SYS_INTERNAL_ERROR.value,
    }
    # "-" is the context default: no middleware ran, so there is nothing to
    # look up by it.
    if reference and reference != "-":
        content["reference"] = reference
    return JSONResponse(status_code=500, content=content)


# ============================================
# Routes
# ============================================

# Include API v1 router
app.include_router(api_router, prefix="/api/v1")

# Include public portal API (no /api/v1 prefix - uses /api/public/v1)
app.include_router(
    public_portal_router, prefix="/api", responses=public_responses.PORTAL
)

# Include the department's History for its website (/api/public/v1/history):
# the portal-key API, then the signed files and the widget, which a browser
# reaches without a key.
app.include_router(
    public_history_router, prefix="/api", responses=public_responses.PORTAL
)
app.include_router(
    public_history_open_router,
    prefix="/api",
    responses=public_responses.TOKEN_ADDRESSED,
)

# Include public forms API (no auth required - uses /api/public/v1/forms)
app.include_router(
    public_forms_router,
    prefix="/api",
    responses={**public_responses.TOKEN_ADDRESSED, **public_responses.BAD_REQUEST},
)

# Include public display API (no auth required - uses /api/public/v1/display)
# BAD_REQUEST because guest check-in raises 400 in three places, and because a
# JSON body FastAPI cannot decode answers 400 "There was an error parsing the
# body" before validation runs at all — a 422 only covers a body that decoded.
# Declaring 429/404 alone was right while this router was GET-only; the forms
# and finance-approval routers, which also take bodies, already declare 400.
app.include_router(
    public_display_router,
    prefix="/api",
    responses={**public_responses.TOKEN_ADDRESSED, **public_responses.BAD_REQUEST},
)

# Include the event guest QR code API (no auth — the path's token, issued by an
# events.manage holder, is the credential). The kiosk guest path's twin for an
# event held where there is no room display, so it declares the same codes.
app.include_router(
    public_event_guest_router,
    prefix="/api",
    responses={**public_responses.TOKEN_ADDRESSED, **public_responses.BAD_REQUEST},
)

# Include the applicant follow-up form API (no auth — the path's token, emailed
# by a Follow-up Form stage, is the credential; 409 once a form is submitted).
app.include_router(
    public_follow_up_forms_router,
    prefix="/api",
    responses={
        **public_responses.TOKEN_ADDRESSED,
        **public_responses.BAD_REQUEST,
        **public_responses.CONFLICT,
    },
)

# Include the preceptor shift evaluation API (no auth — the path's token, from
# a preceptor link's QR code or email, is the credential; 409 once submitted).
app.include_router(
    public_shift_evaluations_router,
    prefix="/api",
    responses={
        **public_responses.TOKEN_ADDRESSED,
        **public_responses.BAD_REQUEST,
        **public_responses.CONFLICT,
    },
)

# Include public calendar ICS feeds (no auth — token-protected: the per-member
# shifts feed at /api/public/v1/calendar/{token}.ics and the department events
# feed at /api/public/v1/calendar/org/{token}.ics)
app.include_router(
    public_calendar_router, prefix="/api", responses=public_responses.TOKEN_ADDRESSED
)

app.include_router(sf_webhook_router, prefix="/api", responses=public_responses.WEBHOOK)
app.include_router(
    paypal_webhook_router, prefix="/api", responses=public_responses.WEBHOOK
)
app.include_router(
    zeffy_webhook_router, prefix="/api", responses=public_responses.WEBHOOK
)

# Include Documenso & Cal.com inbound webhooks
# (no auth — uses /api/public/v1/webhooks/{documenso,calcom})
app.include_router(
    integrations_webhook_router, prefix="/api", responses=public_responses.WEBHOOK
)

# Include public finance approval endpoints (external approvers act via an
# emailed token link — /api/public/v1/finance/approvals/{token})
app.include_router(
    finance_approvals_router,
    prefix="/api",
    responses={**public_responses.TOKEN_ADDRESSED, **public_responses.BAD_REQUEST},
)

# Branded installable-app assets — the department's logo rendered into the
# manifest icons and the iOS home-screen icon and launch images
# (/api/public/v1/branding). Unauthenticated because a browser fetches these
# while deciding whether the site is installable, with no session and no
# credentials; a department with no logo answers 404 and the reverse proxy
# serves the shipped icon instead.
app.include_router(
    public_branding_router,
    prefix="/api",
    responses={**public_responses.RATE_LIMITED, **public_responses.NOT_FOUND},
)

# Public legal text (privacy policy / terms) for the anonymous /privacy and
# /terms pages — /api/public/v1/legal
app.include_router(
    public_legal_router, prefix="/api", responses=public_responses.RATE_LIMITED
)

# Minutes the department chose to post publicly, behind the /public/minutes
# page — /api/public/v1/minutes
app.include_router(
    public_minutes_router,
    prefix="/api",
    responses={**public_responses.RATE_LIMITED, **public_responses.NOT_FOUND},
)

# The department's own public website, as server-rendered HTML. No /api
# prefix: it is reached only on the public website port, where the web server
# maps that address's root onto /public-site, and the members' address never
# proxies it.
app.include_router(public_site_router)

# RFC 9116 vulnerability-disclosure pointer. Mounted at the root (no /api
# prefix) because the spec fixes the path at /.well-known/security.txt;
# nginx routes that exact path to the backend.
app.include_router(security_txt_router)

# The link shortener's redirect (/go/<code>). Mounted at the root so the link
# is short; the frontend's web server hands /go/ to the backend.
app.include_router(public_short_links_router)

# The physicals information page by an applicant's private link
# (/api/public/v1/physicals): the path's signed token is the credential.
app.include_router(
    public_screening_info_router,
    prefix="/api",
    responses=public_responses.TOKEN_ADDRESSED,
)

# Claude MCP OAuth 2.1 authorization server (authorize, token, revoke and the
# RFC 8414 / RFC 9728 metadata). No prefix: the router names its own paths,
# because two of them sit at the root under /.well-known/ where the RFCs put
# them, beside /api/ copies the shipped proxy rules already reach. Every
# route answers 404 unless the deployment sets MCP_OAUTH_ENABLED and a valid
# MCP_OAUTH_ISSUER_URL.
app.include_router(mcp_oauth_router, responses=public_responses.RATE_LIMITED)

# Claude MCP endpoint (bearer service key, per-organization opt-in). Routed
# under /api/ so existing reverse-proxy rules reach it; the endpoint itself
# refuses everything until an organization connects the integration and
# issues a key. The server object is built once; see the lifespan for the
# per-start session manager.
mcp_server = build_mcp_server()
app.state.mcp_session_manager = None
_mcp_endpoint = McpEndpoint()
# McpEndpoint is an ASGI app, not a request handler, so add_route()'s signature
# rejects it; Route accepts either, and include_router() registers it.
_mcp_router = APIRouter(
    routes=[
        Route(_mcp_path, _mcp_endpoint, include_in_schema=False)
        for _mcp_path in (MCP_MOUNT_PATH, MCP_MOUNT_PATH + "/")
    ]
)
app.include_router(_mcp_router)


# Health check endpoint
@app.get("/health")
async def health_check():
    """
    Minimal health check endpoint for load balancers and Docker healthchecks.

    Use the ready flag for readiness; the process can answer during startup.

    SEC: After startup, returns only status and ready flag — no version,
    environment, or internal service state that could help fingerprint the system.
    Use /health/detailed (unauthenticated, ENVIRONMENT=development only) for
    diagnostics.
    """
    from fastapi.responses import JSONResponse

    overall_status = "healthy"
    db_status = "connected"
    redis_status = "connected"
    schema_error = None

    # Check if startup had fatal errors
    if startup_status.phase == "error" or any(
        "schema" in e.lower() for e in startup_status.errors
    ):
        overall_status = "unhealthy"
        schema_error = "Database schema is inconsistent. " + SCHEMA_RECOVERY_GUIDANCE

    # Check database connectivity
    try:
        from sqlalchemy import text as sa_text

        from app.core.database import database_manager

        session_factory = database_manager.session_factory
        if database_manager.is_connected and session_factory is not None:
            async with session_factory() as session:
                await session.execute(sa_text("SELECT 1"))
        else:
            db_status = "disconnected"
            if overall_status == "healthy":
                overall_status = "degraded"
    except Exception as e:
        logger.error(f"Health check - database error: {e}")
        db_status = "error"
        overall_status = "unhealthy"

    # Check Redis connectivity
    try:
        from app.core.cache import cache_manager

        redis_client = cache_manager.redis
        if cache_manager.is_connected and redis_client is not None:
            await redis_client.ping()
        else:
            redis_status = "disconnected"
            if overall_status == "healthy":
                overall_status = "degraded"
    except Exception as e:
        logger.error(f"Health check - redis error: {e}")
        redis_status = "error"
        if overall_status == "healthy":
            overall_status = "degraded"

    startup_complete = startup_status.ready
    if startup_complete and (
        db_status != "connected"
        or (settings.REDIS_REQUIRED and redis_status != "connected")
    ):
        overall_status = "unhealthy"

    body: dict = {
        "status": overall_status,
        "ready": startup_complete and overall_status != "unhealthy",
    }

    # SEC: Expose detailed service state only during startup (for the
    # onboarding UI which displays startup progress).  Once the app is
    # started, a dependency failure must not re-expose those details.
    if not startup_complete:
        body["version"] = settings.VERSION
        body["startup"] = startup_status.to_dict()
        body["checks"] = {
            "database": db_status,
            "redis": redis_status,
        }
        if schema_error:
            body["schema_error"] = schema_error

    status_code = 503 if overall_status == "unhealthy" else 200
    return JSONResponse(content=body, status_code=status_code)


@app.get("/health/detailed")
async def health_check_detailed():
    """
    Detailed health check with system information.

    Served only when ENVIRONMENT is "development". It has no auth dependency and
    reports configuration flags and host load, so staging, which is often
    reachable from the internet, must not serve it either. Any other value
    answers 404, the same response as a path that does not exist.
    """
    if settings.ENVIRONMENT != "development":
        raise StarletteHTTPException(status_code=404)

    import psutil

    return {
        "status": "healthy",
        "version": settings.VERSION,
        "environment": settings.ENVIRONMENT,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "system": {
            # interval=1 sleeps inside the event loop, so each unauthenticated
            # request stalled every other request for a second. interval=None
            # reads usage since the previous call instead (0.0 on the first).
            "cpu_percent": psutil.cpu_percent(interval=None),
            "memory_percent": psutil.virtual_memory().percent,
            "disk_percent": psutil.disk_usage("/").percent,
        },
        "configuration": {
            "debug": settings.DEBUG,
            "enable_docs": settings.ENABLE_DOCS,
            "email_enabled": settings.EMAIL_ENABLED,
            "redis_enabled": bool(settings.REDIS_HOST),
        },
    }


@app.get("/")
async def root():
    """Root endpoint"""
    return {
        "message": "The Logbook API",
        "version": settings.VERSION,
        "docs": "/docs" if settings.ENABLE_DOCS else "Documentation disabled",
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=settings.PORT,
        reload=settings.ENVIRONMENT == "development",
        log_level="info",
    )
