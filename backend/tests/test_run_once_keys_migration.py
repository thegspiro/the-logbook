"""Migration 2d48f7a99f89: the rows already stored are settled before the keys.

Run with duplicates present, because a unique key that holds on an empty table
proves nothing (CLAUDE.md pitfall #35). SQLite cannot add a constraint or alter
a column, so those steps are recorded; what is checked is what each table holds
at the moment its key is added.
"""

import importlib.util
import json
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.models.election import Candidate, ManualBallotBatch
from app.models.external_shift_hours import ExternalShiftHours
from app.models.finance import MemberDues
from app.models.training import ShiftEquipmentCheckItem

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_2d48f7a99f89_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

SCHEMA = (
    "CREATE TABLE organizations (id TEXT PRIMARY KEY)",
    "CREATE TABLE document_folders (id TEXT PRIMARY KEY, organization_id TEXT, "
    "slug TEXT, name TEXT, description TEXT, sort_order INTEGER, icon TEXT, "
    "color TEXT, visibility TEXT, is_system INTEGER, parent_id TEXT)",
    "CREATE TABLE member_dues (id TEXT PRIMARY KEY, dues_schedule_id TEXT, "
    "user_id TEXT, amount_paid NUMERIC, waived_at TEXT, created_at TEXT)",
    "CREATE TABLE dues_payments (id TEXT PRIMARY KEY, member_dues_id TEXT)",
    "CREATE TABLE candidates (id TEXT PRIMARY KEY, election_id TEXT, user_id TEXT, "
    "position TEXT, accepted INTEGER, statement TEXT, "
    "merged_into_candidate_id TEXT, created_at TEXT)",
    "CREATE TABLE apparatus (id TEXT PRIMARY KEY, organization_id TEXT, "
    "has_deficiency INTEGER DEFAULT 0, deficiency_since TEXT)",
    "CREATE TABLE shift_equipment_checks (id TEXT PRIMARY KEY, organization_id TEXT, "
    "apparatus_id TEXT, checked_at TEXT, updated_at TEXT, overall_status TEXT, "
    "total_items INTEGER, completed_items INTEGER, failed_items INTEGER)",
    "CREATE TABLE votes (id TEXT PRIMARY KEY, candidate_id TEXT)",
    "CREATE TABLE shift_equipment_check_items (id TEXT PRIMARY KEY, check_id TEXT, "
    "template_item_id TEXT, status TEXT, notes TEXT, photo_urls TEXT, "
    "created_at TEXT)",
)


def _migration():
    spec = importlib.util.spec_from_file_location("run_once_keys", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def db():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        for statement in SCHEMA:
            connection.execute(sa.text(statement))
    try:
        yield engine
    finally:
        engine.dispose()


def _add(engine, table, **values):
    names = ", ".join(values)
    slots = ", ".join(f":{n}" for n in values)
    with engine.begin() as connection:
        connection.execute(
            sa.text(f"INSERT INTO {table} ({names}) VALUES ({slots})"), values
        )


def _all(engine, sql):
    with engine.begin() as connection:
        return [tuple(r) for r in connection.execute(sa.text(sql)).fetchall()]


def _upgrade(engine):
    """Run the upgrade; returns {table: rows that would break its key}."""
    module = _migration()
    clashes = {}
    with engine.begin() as connection:

        def record(name, table, columns):
            grouped = ", ".join(columns)
            present = " AND ".join(f"{c} IS NOT NULL" for c in columns)
            clashes[table] = connection.execute(
                sa.text(
                    f"SELECT {grouped} FROM {table} WHERE {present} "
                    f"GROUP BY {grouped} HAVING COUNT(*) > 1"
                )
            ).fetchall()

        with Operations.context(MigrationContext.configure(connection)):
            with (
                patch.object(module.op, "create_unique_constraint", record),
                patch.object(module.op, "alter_column"),
            ):
                module.upgrade()
    return clashes


def _dues(engine, row_id, created, **extra):
    values = {"amount_paid": 0, "waived_at": None, **extra}
    _add(
        engine,
        "member_dues",
        id=row_id,
        dues_schedule_id="annual",
        user_id="member",
        created_at=created,
        **values,
    )


class TestDues:
    def test_the_row_with_a_payment_is_kept_over_an_older_untouched_one(self, db):
        _dues(db, "untouched", "2026-01-01")
        _dues(db, "paid", "2026-01-02")
        _add(db, "dues_payments", id="p1", member_dues_id="paid")

        assert _upgrade(db)["member_dues"] == []
        assert _all(db, "SELECT id FROM member_dues") == [("paid",)]

    def test_the_oldest_is_kept_when_none_was_touched(self, db):
        _dues(db, "second", "2026-01-02")
        _dues(db, "first", "2026-01-01")

        _upgrade(db)

        assert _all(db, "SELECT id FROM member_dues") == [("first",)]

    def test_two_rows_carrying_money_stop_the_upgrade_and_are_named(self, db):
        _dues(db, "paid", "2026-01-01", amount_paid=50)
        _dues(db, "waived", "2026-01-02", waived_at="2026-02-01")

        with pytest.raises(RuntimeError, match="paid, waived"):
            _upgrade(db)

        assert len(_all(db, "SELECT id FROM member_dues")) == 2


def _candidate(engine, row_id, created, **extra):
    values = {"accepted": 0, "statement": None, "votes": 0, **extra}
    for n in range(values.pop("votes")):
        _add(engine, "votes", id=f"{row_id}-{n}", candidate_id=row_id)
    _add(
        engine,
        "candidates",
        id=row_id,
        election_id="e1",
        user_id="member",
        position="Chief",
        created_at=created,
        **values,
    )


class TestCandidates:
    def test_a_voteless_extra_goes_after_its_answer_is_carried_over(self, db):
        _candidate(db, "voted", "2026-01-02", votes=2)
        _candidate(db, "extra", "2026-01-01", accepted=1, statement="Elect me")

        assert _upgrade(db)["candidates"] == []
        assert _all(db, "SELECT id, accepted, statement FROM candidates") == [
            ("voted", 1, "Elect me")
        ]

    def test_an_extra_holding_votes_is_merged_and_not_deleted(self, db):
        _candidate(db, "first", "2026-01-01", votes=3)
        _candidate(db, "second", "2026-01-02", accepted=1, votes=1)

        assert _upgrade(db)["candidates"] == []
        # Only the kept row is accepted: an accepted one is offered on ballots.
        assert _all(
            db,
            "SELECT id, user_id, merged_into_candidate_id, accepted "
            "FROM candidates ORDER BY id",
        ) == [("first", "member", None, 1), ("second", None, "first", 0)]
        assert len(_all(db, "SELECT id FROM votes")) == 4

    def test_write_ins_without_a_member_are_left_alone(self, db):
        for row_id in ("w1", "w2"):
            _add(
                db,
                "candidates",
                id=row_id,
                election_id="e1",
                user_id=None,
                position="Chief",
                accepted=1,
                created_at="2026-01-01",
            )

        _upgrade(db)

        assert len(_all(db, "SELECT id FROM candidates")) == 2


def _result(engine, row_id, created, status, notes=None, photos=None):
    _add(
        engine,
        "shift_equipment_check_items",
        id=row_id,
        check_id="c1",
        template_item_id="t1",
        status=status,
        notes=notes,
        photo_urls=json.dumps(photos) if photos else None,
        created_at=created,
    )


class TestCheckResults:
    def test_a_fault_outranks_a_newer_pass_and_keeps_every_photo(self, db):
        _result(db, "fault", "2026-01-01", "fail", "Cracked", ["a.jpg"])
        _result(db, "pass", "2026-01-02", "pass", "Looks fine", ["a.jpg", "b.jpg"])

        assert _upgrade(db)["shift_equipment_check_items"] == []
        ((row_id, status, notes, photos),) = _all(
            db, "SELECT id, status, notes, photo_urls FROM shift_equipment_check_items"
        )
        assert (row_id, status, notes) == ("fault", "fail", "Cracked\nLooks fine")
        assert json.loads(photos) == ["a.jpg", "b.jpg"]

    def test_an_answer_outranks_a_newer_blank(self, db):
        _result(db, "answered", "2026-01-01", "pass")
        _result(db, "blank", "2026-01-02", "not_checked")

        _upgrade(db)

        assert _all(db, "SELECT id FROM shift_equipment_check_items") == [("answered",)]

    @pytest.mark.parametrize(
        ("stored", "statuses", "settled"),
        [
            # The passing completion wrote the summary last.
            (("pass", 2, 2, 0), ("fail", "pass"), ("fail", 2, 2, 1)),
            # Not a pass, so nothing hides the fault, and the count stays as
            # the crew's completion stored it.
            (("fail", 2, 2, 2), ("fail", "fail"), ("fail", 2, 2, 2)),
            (("fail", 3, 3, 1), ("pass", "pass"), ("fail", 3, 3, 1)),
            (("incomplete", 3, 2, 0), ("fail", "pass"), ("incomplete", 3, 2, 0)),
            # A total counted while both answers were there does not make a
            # finished check unfinished.
            (("pass", 3, 3, 0), ("pass", "pass"), ("pass", 3, 3, 0)),
        ],
    )
    def test_the_check_reports_what_its_surviving_lines_say(
        self, db, stored, statuses, settled
    ):
        status, total, completed, failed = stored
        _add(
            db,
            "shift_equipment_checks",
            id="c1",
            overall_status=status,
            total_items=total,
            completed_items=completed,
            failed_items=failed,
        )
        _result(db, "older", "2026-01-01", statuses[0])
        _result(db, "newer", "2026-01-02", statuses[1])
        _add(
            db,
            "shift_equipment_check_items",
            id="other-line",
            check_id="c1",
            template_item_id="t2",
            status="pass",
            created_at="2026-01-01",
        )

        _upgrade(db)

        assert _all(
            db,
            "SELECT overall_status, total_items, completed_items, failed_items "
            "FROM shift_equipment_checks",
        ) == [settled]

    def test_a_retired_question_does_not_finish_a_check(self, db):
        _add(
            db,
            "shift_equipment_checks",
            id="c1",
            overall_status="incomplete",
            total_items=2,
            completed_items=1,
            failed_items=0,
        )
        _result(db, "older", "2026-01-01", "pass")
        _result(db, "newer", "2026-01-02", "pass")
        _add(
            db,
            "shift_equipment_check_items",
            id="retired",
            check_id="c1",
            template_item_id=None,
            status="fail",
            created_at="2025-12-01",
        )

        _upgrade(db)

        assert _all(
            db,
            "SELECT overall_status, completed_items, failed_items "
            "FROM shift_equipment_checks",
        ) == [("incomplete", 1, 0)]

    @pytest.mark.parametrize(
        ("later", "flagged"),
        [
            (None, (1, "2026-01-05 08:00")),
            (("incomplete", "2026-01-06 08:00"), (1, "2026-01-05 08:00")),
            (("pass", "2026-01-06 08:00"), (0, None)),
            # Started later, but finished first.
            (("pass", "2026-01-03 09:00"), (1, "2026-01-05 08:00")),
            # Never edited, so it was finished when it was filed.
            (("pass", None), (1, "2026-01-05 08:00")),
        ],
    )
    def test_a_fault_kept_on_the_latest_check_flags_the_apparatus(
        self, db, later, flagged
    ):
        """The passing completion cleared the flag. A newer verdict stands."""
        _add(db, "apparatus", id="e1", organization_id="o1")
        # A draft begun on the 2nd and finished on the 5th.
        checks = [("c1", "2026-01-02 08:00", "2026-01-05 08:00", "pass")]
        if later:
            status, finished = later
            checks.append(("c2", "2026-01-03 08:00", finished, status))
        for check_id, checked_at, updated_at, status in checks:
            _add(
                db,
                "shift_equipment_checks",
                id=check_id,
                organization_id="o1",
                apparatus_id="e1",
                checked_at=checked_at,
                updated_at=updated_at,
                overall_status=status,
                total_items=1,
                completed_items=1,
                failed_items=0,
            )
        _result(db, "older", "2026-01-02 08:00", "fail")
        _result(db, "newer", "2026-01-02 08:01", "pass")

        _upgrade(db)

        assert _all(db, "SELECT has_deficiency, deficiency_since FROM apparatus") == [
            flagged
        ]


class TestMedicalScreeningFolder:
    def test_only_an_organization_without_one_gets_it(self, db):
        _add(db, "organizations", id="has")
        _add(db, "organizations", id="lacks")
        _add(
            db,
            "document_folders",
            id="f1",
            organization_id="has",
            slug="medical-screening",
            is_system=1,
        )

        _upgrade(db)
        _upgrade(db)

        assert _all(
            db,
            "SELECT organization_id, name, visibility, is_system "
            "FROM document_folders ORDER BY organization_id",
        ) == [
            ("has", None, None, 1),
            ("lacks", "Medical Screening", "organization", 1),
        ]


@pytest.mark.parametrize(
    ("model", "columns"),
    [
        # The period joined this key later (5b7e19c4d2a8).
        (MemberDues, ("dues_schedule_id", "user_id", "billing_period")),
        (Candidate, ("election_id", "user_id", "position")),
        (ManualBallotBatch, ("election_id", "client_batch_key")),
        (ExternalShiftHours, ("user_id", "client_request_id")),
        (ShiftEquipmentCheckItem, ("check_id", "template_item_id")),
    ],
)
def test_the_model_declares_the_key(model, columns):
    keys = {
        tuple(c.name for c in con.columns)
        for con in model.__table__.constraints
        if isinstance(con, sa.UniqueConstraint)
    }
    assert columns in keys
