"""A member's rank keeps a dated history, whichever path sets it.

The migration is run for real against scratch tables with rows present
(CLAUDE.md pitfall #35); the hook against the test database.
"""

import importlib.util
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models import member_rank_term
from app.models.history import (
    HistoricalMemberPeriodTitle,
    HistoryTermReview,
    HistoryTrackedPosition,
)
from app.models.member_rank_term import MemberRankTerm
from app.models.operational_rank import OperationalRank
from tests.test_history_module import _org, _user

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_c3a86e19f4d2_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_position_changes", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_the_open_marker_is_the_models():
    assert MIGRATION._OPEN_MARKER_EXPRESSION == member_rank_term.OPEN_MARKER_EXPRESSION


@pytest.mark.integration
class TestTheHook:
    async def _terms(self, db, user_id):
        rows = await db.scalars(
            sa.select(MemberRankTerm)
            .where(MemberRankTerm.user_id == user_id)
            .order_by(MemberRankTerm.ended_at.is_(None), MemberRankTerm.ended_at)
            .execution_options(populate_existing=True)
        )
        return [
            (t.rank_code, t.rank_name, t.started_at is None, t.ended_at is None)
            for t in rows.all()
        ]

    async def test_a_change_closes_one_term_and_opens_the_next(self, db_session):
        org_id = await _org(db_session)
        db_session.add(
            OperationalRank(
                organization_id=org_id, rank_code="fire_chief", display_name="Chief"
            )
        )
        member = await _user(db_session, org_id, "Ruth")
        member.rank = "deputy_chief"
        await db_session.flush()
        member.rank = "fire_chief"
        await db_session.flush()
        assert await self._terms(db_session, member.id) == [
            ("deputy_chief", "Deputy Chief", False, False),
            ("fire_chief", "Chief", False, True),
        ]
        member.rank = None
        await db_session.flush()
        assert [t[3] for t in await self._terms(db_session, member.id)] == [
            False,
            False,
        ]

    async def test_an_edit_that_leaves_the_rank_alone_opens_nothing(self, db_session):
        member = await _user(db_session, await _org(db_session), "Ruth")
        member.rank = "captain"
        await db_session.flush()
        member.first_name = "Ruthie"
        member.rank = "captain"
        await db_session.flush()
        assert len(await self._terms(db_session, member.id)) == 1


@pytest.fixture
def scratch(monkeypatch):
    """The migration aimed at tables of its own, beside their real names."""
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    schema = f"{prefix}ranks"
    with engine.connect() as conn:
        conn.exec_driver_sql(f"CREATE DATABASE `{schema}`")
    aimed = sa.create_engine(
        sa.make_url(settings.SYNC_DATABASE_URL).set(database=schema)
    )
    try:
        yield SimpleNamespace(engine=aimed)
    finally:
        aimed.dispose()
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP DATABASE `{schema}`")
        engine.dispose()


def _run(s, step) -> None:
    with s.engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _existing(s) -> None:
    key = "id VARCHAR(36) PRIMARY KEY"
    with s.engine.connect() as conn:
        for statement in (
            f"CREATE TABLE organizations ({key}) ENGINE=InnoDB",
            f"CREATE TABLE positions ({key}) ENGINE=InnoDB",
            f"CREATE TABLE member_position_terms ({key}) ENGINE=InnoDB",
            f"CREATE TABLE users ({key}, organization_id VARCHAR(36) NOT NULL, "
            "`rank` VARCHAR(100) NULL) ENGINE=InnoDB",
            f"CREATE TABLE operational_ranks ({key}, organization_id VARCHAR(36), "
            "rank_code VARCHAR(100), display_name VARCHAR(200)) ENGINE=InnoDB",
            f"CREATE TABLE historical_member_period_titles ({key}) ENGINE=InnoDB",
            "INSERT INTO historical_member_period_titles VALUES ('t')",
            "INSERT INTO organizations VALUES ('o')",
            "INSERT INTO operational_ranks VALUES ('r', 'o', 'fire_chief', 'Chief')",
            "INSERT INTO users VALUES ('chief', 'o', 'fire_chief'), "
            "('gone', 'o', 'truck_boss'), ('blank', 'o', ''), ('none', 'o', NULL)",
        ):
            conn.exec_driver_sql(statement)
        conn.commit()


def _tables(s) -> set[str]:
    with s.engine.connect() as conn:
        return set(sa.inspect(conn).get_table_names())


NEW = {"member_rank_terms", "history_tracked_positions", "history_term_reviews"}


@pytest.mark.integration
class TestTheMigration:
    def test_an_empty_database_is_left_alone(self, scratch):
        _run(scratch, MIGRATION.upgrade)
        assert _tables(scratch) == set()
        _run(scratch, MIGRATION.downgrade)

    def test_each_rank_held_gets_one_open_term_with_no_start(self, scratch):
        _existing(scratch)
        for _ in range(2):
            _run(scratch, MIGRATION.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(
                "SELECT user_id, rank_code, rank_name, started_at, open_marker "
                "FROM member_rank_terms ORDER BY user_id"
            ).all()
        assert [tuple(r) for r in rows] == [
            ("chief", "fire_chief", "Chief", None, 1),
            ("gone", "truck_boss", "truck boss", None, 1),
        ]
        _run(scratch, MIGRATION.downgrade)
        _run(scratch, MIGRATION.downgrade)
        assert not NEW & _tables(scratch)

    def test_a_title_on_a_record_can_be_linked_to_a_time_in_a_rank(self, scratch):
        _existing(scratch)
        for _ in range(2):
            _run(scratch, MIGRATION.upgrade)
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(
                "UPDATE historical_member_period_titles SET rank_term_id = "
                "(SELECT id FROM member_rank_terms WHERE user_id = 'chief')"
            )
            conn.exec_driver_sql("DELETE FROM member_rank_terms")
            assert conn.exec_driver_sql(
                "SELECT id, rank_term_id FROM historical_member_period_titles"
            ).all() == [("t", None)]
            (key,) = sa.inspect(conn).get_foreign_keys(
                HistoricalMemberPeriodTitle.__tablename__
            )
            assert key["name"] in {
                k.constraint.name
                for k in HistoricalMemberPeriodTitle.__table__.foreign_keys
            }
        _run(scratch, MIGRATION.downgrade)
        with scratch.engine.connect() as conn:
            assert [
                c["name"]
                for c in sa.inspect(conn).get_columns("historical_member_period_titles")
            ] == ["id"]

    def test_the_tables_are_the_models(self, scratch):
        """Every name, so ``create_all`` and the migration build one schema."""
        _existing(scratch)
        _run(scratch, MIGRATION.upgrade)
        for model in (MemberRankTerm, HistoryTrackedPosition, HistoryTermReview):
            table = model.__table__
            with scratch.engine.connect() as conn:
                found = sa.inspect(conn)
                assert {
                    c["name"]: c["nullable"] for c in found.get_columns(table.name)
                } == {c.name: c.nullable for c in table.columns}
                assert {k["name"] for k in found.get_foreign_keys(table.name)} == {
                    k.constraint.name for k in table.foreign_keys
                }
                assert {
                    k["name"] for k in found.get_unique_constraints(table.name)
                } == {
                    c.name
                    for c in table.constraints
                    if isinstance(c, sa.UniqueConstraint)
                }
                assert {i.name for i in table.indexes} <= {
                    i["name"] for i in found.get_indexes(table.name)
                }
