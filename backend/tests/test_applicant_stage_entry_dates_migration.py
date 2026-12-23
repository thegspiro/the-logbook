"""Migration b6bde0c97449: date the stages existing applicants have already reached.

Run against a real (SQLite) connection, with rows as the release before it
left them: every stage row created on the application date.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_b6bde0c97449_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

APPLIED = "2026-11-01 09:00:00.000000"

SCHEMA = (
    "CREATE TABLE membership_pipeline_steps (id TEXT PRIMARY KEY, sort_order INTEGER)",
    "CREATE TABLE prospective_members (id TEXT PRIMARY KEY, current_step_id TEXT,"
    " status TEXT, created_at DATETIME)",
    "CREATE TABLE prospect_activity_log (id INTEGER PRIMARY KEY, prospect_id TEXT,"
    " action TEXT, details TEXT, created_at DATETIME)",
    "CREATE TABLE prospect_step_progress (id TEXT PRIMARY KEY, prospect_id TEXT,"
    " step_id TEXT, status TEXT, completed_at DATETIME, created_at DATETIME,"
    " updated_at DATETIME)",
    "INSERT INTO membership_pipeline_steps VALUES ('s1', 0), ('s2', 1), ('s3', 2)",
)


def _call(engine, name):
    spec = importlib.util.spec_from_file_location("stage_entry", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, name)()


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    with database.begin() as connection:
        for statement in SCHEMA:
            connection.exec_driver_sql(statement)
    yield database
    database.dispose()


def _stamp(day):
    return f"2026-{day} 09:00:00.000000" if day else None


def _applicant(engine, current, stages, status="active", moves=()):
    """``stages``: step -> (status, completed day). ``moves``: log entries."""
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "INSERT INTO prospective_members VALUES ('pat', ?, ?, ?)",
            (current, status, APPLIED),
        )
        for step, (state, completed) in stages.items():
            connection.exec_driver_sql(
                "INSERT INTO prospect_step_progress VALUES (?, 'pat', ?, ?, ?, ?, ?)",
                (step, step, state, _stamp(completed), APPLIED, APPLIED),
            )
        for action, details, day in moves:
            connection.exec_driver_sql(
                "INSERT INTO prospect_activity_log"
                " (prospect_id, action, details, created_at) VALUES ('pat', ?, ?, ?)",
                (action, details, _stamp(day)),
            )


def _entered(engine):
    with engine.connect() as connection:
        rows = connection.exec_driver_sql(
            "SELECT step_id, entered_at FROM prospect_step_progress"
        ).all()
    return {step: value and value[5:10] for step, value in rows}


def test_each_stage_is_dated_from_the_completion_before_it(engine):
    _applicant(
        engine,
        "s3",
        {
            "s1": ("completed", "11-10"),
            "s2": ("skipped", "11-20"),
            "s3": ("in_progress", None),
        },
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": "11-10", "s3": "11-20"}


def test_a_stage_not_reached_stays_undated(engine):
    _applicant(
        engine,
        "s1",
        {
            "s1": ("in_progress", None),
            "s2": ("pending", None),
            "s3": ("pending", None),
        },
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": None, "s3": None}


@pytest.mark.parametrize(
    ("action", "key"),
    [
        ("prospect_regressed", "to_step_id"),
        ("stage_assigned", "step_id"),
        ("step_deleted_auto_moved", "moved_to_step_id"),
    ],
)
def test_a_direct_move_dates_the_stage_it_landed_on(engine, action, key):
    _applicant(
        engine,
        "s2",
        {
            "s1": ("completed", "11-10"),
            "s2": ("in_progress", None),
            "s3": ("pending", None),
        },
        moves=[(action, f'{{"{key}": "s2"}}', "11-25")],
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": "11-25", "s3": None}


def test_an_arrival_after_the_stages_own_completion_is_not_used(engine):
    """A reordered pipeline can put a later completion on an earlier stage."""
    _applicant(
        engine,
        "s3",
        {
            "s1": ("completed", "11-20"),
            "s2": ("completed", "11-10"),
            "s3": ("in_progress", None),
        },
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": "11-01", "s3": "11-20"}


def test_unreadable_activity_details_are_passed_over(engine):
    _applicant(
        engine,
        "s1",
        {"s1": ("in_progress", None)},
        moves=[
            ("prospect_regressed", "not json", "11-25"),
            ("prospect_regressed", "[]", "11-25"),
            ("stage_assigned", None, "11-25"),
        ],
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01"}


def test_a_missing_current_stage_row_is_added_with_its_date(engine):
    _applicant(engine, "s2", {"s1": ("completed", "11-10")})
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": "11-10"}


def test_a_rejected_applicant_gains_the_missing_row_too(engine):
    """They can be reopened, and would then complete an undated stage."""
    _applicant(engine, "s2", {"s1": ("completed", "11-10")}, status="rejected")
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01", "s2": "11-10"}


def test_a_converted_applicant_gains_no_row(engine):
    _applicant(engine, "s2", {"s1": ("completed", "11-10")}, status="transferred")
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-01"}


def test_an_advance_is_dated_even_after_the_stages_were_reordered(engine):
    """s1 now sorts before s2, but they went from s2 to s1."""
    _applicant(
        engine,
        "s1",
        {"s1": ("in_progress", None), "s2": ("completed", "11-20")},
        moves=[("prospect_advanced", '{"to_step_id": "s1"}', "11-20")],
    )
    _call(engine, "upgrade")
    assert _entered(engine) == {"s1": "11-20", "s2": "11-01"}


def test_a_second_run_changes_nothing(engine):
    _applicant(engine, "s2", {"s1": ("completed", "11-10")})
    _call(engine, "upgrade")
    before = _entered(engine)
    _call(engine, "upgrade")
    assert _entered(engine) == before


def test_downgrade_drops_the_column_and_keeps_the_rows(engine):
    _applicant(engine, "s1", {"s1": ("in_progress", None)})
    _call(engine, "upgrade")
    _call(engine, "downgrade")
    _call(engine, "downgrade")
    columns = {
        c["name"] for c in sa.inspect(engine).get_columns("prospect_step_progress")
    }
    assert "entered_at" not in columns
    with engine.connect() as connection:
        assert (
            connection.exec_driver_sql(
                "SELECT COUNT(*) FROM prospect_step_progress"
            ).scalar()
            == 1
        )


def test_a_database_without_the_table_is_skipped():
    _call(sa.create_engine("sqlite://"), "upgrade")
