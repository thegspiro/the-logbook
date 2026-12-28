"""Migration f97cbf00c822: which outside shifts already on record somebody other
than the member stands behind.

Run against a real (SQLite) connection with rows in the table, which the empty
database CI migrates cannot show.
"""

import importlib.util
from datetime import datetime, timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_f97cbf00c822_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

MADE = datetime(2026, 11, 1, 12)
REVIEWED = MADE + timedelta(days=1)
LATER = MADE + timedelta(days=2)


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("vouched_hours", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _engine(rows):
    engine = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    hours = sa.Table(
        "external_shift_hours",
        metadata,
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("user_id", sa.String),
        sa.Column("status", sa.String),
        sa.Column("reviewed_by", sa.String),
        sa.Column("reviewed_at", sa.DateTime),
        sa.Column("created_at", sa.DateTime),
        sa.Column("updated_at", sa.DateTime),
    )
    ledger = sa.Table(
        "imported_source_records",
        metadata,
        sa.Column("record_kind", sa.String),
        sa.Column("record_id", sa.String),
    )
    metadata.create_all(engine)
    with engine.begin() as connection:
        for row_id, by, reviewed, updated, status in rows:
            connection.execute(
                hours.insert().values(
                    id=row_id,
                    user_id="member",
                    status=status,
                    reviewed_by=by,
                    reviewed_at=reviewed,
                    created_at=MADE,
                    updated_at=updated,
                )
            )
        for record_id in ("imported", "imported_then_edited"):
            connection.execute(
                ledger.insert().values(
                    record_kind="external_shift_hours", record_id=record_id
                )
            )
    return engine


def test_only_reviewed_and_imported_shifts_left_alone_are_vouched_for():
    engine = _engine(
        [
            ("own_word", None, None, MADE, "counted"),
            ("imported", None, None, MADE, "counted"),
            ("imported_then_edited", None, None, LATER, "counted"),
            ("reviewed", "officer", REVIEWED, REVIEWED, "counted"),
            ("reviewed_then_edited", "officer", REVIEWED, LATER, "counted"),
            ("reviewed_by_themselves", "member", REVIEWED, REVIEWED, "counted"),
            ("rejected", "officer", REVIEWED, REVIEWED, "rejected"),
        ]
    )

    _run(engine, "upgrade")
    _run(engine, "upgrade")

    with engine.connect() as connection:
        rows = connection.execute(
            sa.text("SELECT id, vouched_for FROM external_shift_hours")
        )
        assert {r.id for r in rows if r.vouched_for} == {"imported", "reviewed"}

    _run(engine, "downgrade")
    columns = sa.inspect(engine).get_columns("external_shift_hours")
    assert "vouched_for" not in {c["name"] for c in columns}


def test_a_database_without_the_table_yet_is_left_alone():
    _run(sa.create_engine("sqlite://"), "upgrade")
