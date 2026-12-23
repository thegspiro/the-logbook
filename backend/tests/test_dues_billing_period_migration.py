"""Migration 5b7e19c4d2a8: dues already stored are given their billing period.

Run with rows present (CLAUDE.md pitfall #35). SQLite cannot add or drop a
constraint, so those steps are recorded, with what the table held at the time.
"""

import importlib.util
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.services.dues_periods import period_key
from app.utils.org_timezone import DEFAULT_SCHEDULING_TIMEZONE

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_5b7e19c4d2a8_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

OLD_KEY = "uq_member_dues_schedule_user"
NEW_KEY = "uq_member_dues_schedule_user_period"


def _migration():
    spec = importlib.util.spec_from_file_location("dues_period", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def db():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        for statement in (
            "CREATE TABLE organizations (id TEXT PRIMARY KEY, timezone TEXT)",
            "CREATE TABLE dues_schedules (id TEXT PRIMARY KEY, frequency TEXT)",
            "CREATE TABLE member_dues (id TEXT PRIMARY KEY, organization_id TEXT, "
            "dues_schedule_id TEXT, user_id TEXT, due_date TEXT, "
            f"CONSTRAINT {OLD_KEY} UNIQUE (dues_schedule_id, user_id))",
            "INSERT INTO organizations VALUES ('ny', 'America/New_York'), "
            "('utc', 'UTC'), ('unset', NULL), ('bad', 'Mars/Base')",
            "INSERT INTO dues_schedules VALUES ('annual', 'annual'), "
            "('half', 'semi_annual'), ('quarter', 'quarterly'), ('month', 'monthly')",
        ):
            connection.execute(sa.text(statement))
    try:
        yield engine
    finally:
        engine.dispose()


def _add(engine, row_id, schedule, due, org="ny", user="member"):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "INSERT INTO member_dues "
                "(id, organization_id, dues_schedule_id, user_id, due_date) "
                "VALUES (:id, :org, :schedule, :user, :due)"
            ),
            {
                "id": row_id,
                "org": org,
                "schedule": schedule,
                "user": user,
                "due": due,
            },
        )


def _periods(engine):
    with engine.begin() as connection:
        rows = connection.execute(
            sa.text("SELECT id, billing_period FROM member_dues ORDER BY id")
        )
        return {row.id: row.billing_period for row in rows}


def _run(engine, step):
    """Run one direction; returns the constraint steps in the order taken."""
    module = _migration()
    steps = []
    with engine.begin() as connection:

        def created(name, table, columns):
            blank = connection.scalar(
                sa.text("SELECT COUNT(*) FROM member_dues WHERE billing_period IS NULL")
            )
            steps.append(("create", name, tuple(columns), blank))

        def dropped(name, table, type_):
            steps.append(("drop", name))

        with Operations.context(MigrationContext.configure(connection)):
            with (
                patch.object(module.op, "create_unique_constraint", created),
                patch.object(module.op, "drop_constraint", dropped),
                patch.object(module.op, "alter_column"),
                patch.object(module.op, "drop_column"),
            ):
                getattr(module, step)()
    return steps


class TestUpgrade:
    def test_each_row_gets_the_period_its_due_date_falls_in(self, db):
        due = "2027-08-01 04:00:00.000000"
        for schedule in ("annual", "half", "quarter", "month"):
            _add(db, schedule, schedule, due)

        _run(db, "upgrade")

        assert _periods(db) == {
            "annual": "2027",
            "half": "2027-H2",
            "quarter": "2027-Q3",
            "month": "2027-08",
        }

    def test_the_day_is_the_departments_and_not_utcs(self, db):
        # 02:00 UTC on 1 July is still 30 June in New York.
        due = "2027-07-01 02:00:00.000000"
        for org in ("ny", "utc", "unset", "bad"):
            _add(db, org, "quarter", due, org=org, user=org)

        _run(db, "upgrade")

        assert _periods(db) == {
            "ny": "2027-Q2",
            "utc": "2027-Q3",
            "unset": "2027-Q2",
            "bad": "2027-Q2",
        }
        # The migration keeps its own copy of the default; this is the day the
        # two are known to agree.
        assert str(_migration()._zone(None)) == DEFAULT_SCHEDULING_TIMEZONE

    def test_the_new_key_replaces_the_old_one_once_every_row_has_a_period(self, db):
        _add(db, "one", "annual", "2027-03-01 05:00:00.000000")

        # The new key first: MySQL refuses to drop the only index the
        # dues_schedule_id foreign key can use.
        assert _run(db, "upgrade") == [
            (
                "create",
                NEW_KEY,
                ("dues_schedule_id", "user_id", "billing_period"),
                0,
            ),
            ("drop", OLD_KEY),
        ]

    def test_it_names_periods_as_the_application_does(self):
        from datetime import date

        period = _migration()._period
        for frequency in ("annual", "semi_annual", "quarterly", "monthly"):
            for month in range(1, 13):
                day = date(2027, month, 15)
                assert period(day, frequency) == period_key(day, frequency)


class TestDowngrade:
    @pytest.fixture
    def several_periods(self, db):
        # The table as the upgrade leaves it, without the old key.
        with db.begin() as connection:
            for statement in (
                "DROP TABLE member_dues",
                "CREATE TABLE member_dues (id TEXT PRIMARY KEY, dues_schedule_id "
                "TEXT, user_id TEXT, billing_period TEXT, "
                f"CONSTRAINT {NEW_KEY} UNIQUE "
                "(dues_schedule_id, user_id, billing_period))",
                "INSERT INTO member_dues VALUES "
                "('a', 'quarter', 'member', '2027-Q1')",
            ):
                connection.execute(sa.text(statement))
        return db

    def test_it_restores_the_old_key(self, several_periods):
        assert _run(several_periods, "downgrade") == [
            ("create", OLD_KEY, ("dues_schedule_id", "user_id"), 0),
            ("drop", NEW_KEY),
        ]

    def test_it_stops_when_a_member_was_billed_for_two_periods(self, several_periods):
        with several_periods.begin() as connection:
            connection.execute(
                sa.text(
                    "INSERT INTO member_dues VALUES "
                    "('b', 'quarter', 'member', '2027-Q2')"
                )
            )
        with pytest.raises(RuntimeError, match="more than one period"):
            _run(several_periods, "downgrade")
