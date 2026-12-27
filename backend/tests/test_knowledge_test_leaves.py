"""Leaving an open knowledge test: recorded, warned about, and submitted at the
test's limit. Driven through a real app against MySQL."""

import importlib.util
import uuid
from datetime import timedelta
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, select, text

from app.api.v1.endpoints import knowledge_tests as endpoint
from app.core.config import settings
from app.models.knowledge_test import KnowledgeTest, KnowledgeTestAttempt
from tests.test_knowledge_tests import (
    _client,
    _correct_answers,
    _published_test,
    make_dept,
)

pytestmark = [pytest.mark.integration]


def _leave(**extra) -> dict:
    return {"leave_id": str(uuid.uuid4()), **extra}


@pytest.fixture
async def dept(db_session):
    return await make_dept(db_session)


async def _start(client, test: dict) -> tuple[str, dict]:
    attempt = (await client.post(f"/kt/{test['id']}/attempts")).json()
    return f"/kt/attempts/{attempt['id']}", attempt


async def _leave_and_return(client, url: str) -> dict:
    leave = _leave()
    left = await client.post(f"{url}/leave", json=leave)
    assert left.status_code == 200, left.text
    back = await client.post(f"{url}/return", json=leave)
    assert back.status_code == 200, back.text
    return back.json()


async def test_the_third_leave_submits_and_grades_what_was_answered(db_session, dept):
    test = await _published_test(db_session, dept)
    assert test["leave_limit"] == 3
    async with _client(db_session, dept["member"]) as client:
        url, attempt = await _start(client, test)
        assert attempt["leave_limit"] == 3
        for count in (1, 2):
            body = await _leave_and_return(client, url)
            assert body["leave_count"] == count
            assert body["status"] == "in_progress"
            assert body["open_leave_id"] is None
        # The answers had not been saved: they arrive with the leave.
        answers = _correct_answers(test, attempt)
        answers.popitem()
        ended = (await client.post(f"{url}/leave", json=_leave(answers=answers))).json()
        late = await client.put(f"{url}/answers", json={"answers": {}})
    assert ended["status"] == "submitted"
    assert ended["ended_by_leaving"] is True
    assert ended["leave_count"] == 3
    assert ended["score"] == 80
    assert late.status_code == 409
    async with _client(db_session, dept["officer"]) as client:
        row = (await client.get(f"/kt/{test['id']}/attempts")).json()[0]
    assert (row["leave_count"], row["ended_by_leaving"]) == (3, True)


async def test_a_repeated_report_counts_once(db_session, dept):
    test = await _published_test(db_session, dept)
    leave = _leave()
    async with _client(db_session, dept["member"]) as client:
        url, _ = await _start(client, test)
        away = (await client.post(f"{url}/leave", json=leave)).json()
        assert away["open_leave_id"] == leave["leave_id"]
        # Sent again on return, and once more from a second open tab.
        await client.post(f"{url}/leave", json=leave)
        await client.post(f"{url}/leave", json=_leave())
        await client.post(f"{url}/return", json=leave)
        # The first report arriving after the return.
        body = (await client.post(f"{url}/leave", json=leave)).json()
        body = (await client.post(f"{url}/return", json=leave)).json()
    assert body["leave_count"] == 1
    assert body["open_leave_id"] is None


async def test_time_away_is_measured(db_session, dept, monkeypatch):
    test = await _published_test(db_session, dept)
    leave = _leave()
    real = endpoint._now
    async with _client(db_session, dept["member"]) as client:
        url, _ = await _start(client, test)
        monkeypatch.setattr(endpoint, "_now", lambda: real() + timedelta(seconds=60))
        await client.post(f"{url}/leave", json={**leave, "seconds_ago": 20})
        monkeypatch.setattr(endpoint, "_now", lambda: real() + timedelta(seconds=100))
        body = (await client.post(f"{url}/return", json=leave)).json()
    assert 59 <= body["away_seconds"] <= 61


async def test_time_away_stops_when_the_clock_runs_out(db_session, dept, monkeypatch):
    test = await _published_test(db_session, dept, time_limit_minutes=1)
    leave = _leave()
    real = endpoint._now
    async with _client(db_session, dept["member"]) as client:
        url, _ = await _start(client, test)
        await client.post(f"{url}/leave", json=leave)
        monkeypatch.setattr(endpoint, "_now", lambda: real() + timedelta(hours=1))
        body = (await client.post(f"{url}/return", json=leave)).json()
    assert body["status"] == "submitted"
    assert body["ended_by_leaving"] is False
    assert 58 <= body["away_seconds"] <= 60


async def test_answers_that_cannot_be_saved_do_not_stop_the_leave(db_session, dept):
    test = await _published_test(db_session, dept)
    async with _client(db_session, dept["member"]) as client:
        url, attempt = await _start(client, test)
        saved = _correct_answers(test, attempt)
        await client.put(f"{url}/answers", json={"answers": saved})
        body = (
            await client.post(f"{url}/leave", json=_leave(answers={"nope": ["x"]}))
        ).json()
    assert body["leave_count"] == 1
    assert body["answers"] == saved


async def test_a_cleared_limit_records_and_never_submits(db_session, dept):
    test = await _published_test(db_session, dept, leave_limit=None)
    assert test["leave_limit"] is None
    async with _client(db_session, dept["member"]) as client:
        url, _ = await _start(client, test)
        for _i in range(5):
            body = await _leave_and_return(client, url)
    assert body["status"] == "in_progress"
    assert body["leave_count"] == 5


async def test_an_open_attempt_keeps_the_limit_it_started_with(db_session, dept):
    test = await _published_test(db_session, dept)
    async with _client(db_session, dept["member"]) as client:
        url, _ = await _start(client, test)
    async with _client(db_session, dept["officer"]) as client:
        edited = await client.patch(f"/kt/{test['id']}", json={"leave_limit": 1})
        too_many = await client.patch(f"/kt/{test['id']}", json={"leave_limit": 0})
    assert edited.json()["leave_limit"] == 1
    assert too_many.status_code == 422
    async with _client(db_session, dept["member"]) as client:
        body = await _leave_and_return(client, url)
    assert body["status"] == "in_progress"


async def test_only_the_member_sitting_it_can_report(db_session, dept):
    test = await _published_test(db_session, dept)
    async with _client(db_session, dept["member"]) as client:
        url, attempt = await _start(client, test)
    for viewer in ("officer", "outsider"):
        async with _client(db_session, dept[viewer]) as client:
            assert (await client.post(f"{url}/leave", json=_leave())).status_code == 404
            assert (
                await client.post(f"{url}/return", json=_leave())
            ).status_code == 404
    row = (
        await db_session.execute(
            select(KnowledgeTestAttempt).where(KnowledgeTestAttempt.id == attempt["id"])
        )
    ).scalar_one()
    assert row.leaves == []


def _migration():
    path = next(
        (Path(__file__).parents[1] / "alembic/versions").glob("*_e7a42c91d5b6_*.py")
    )
    spec = importlib.util.spec_from_file_location("leaves_migration", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _upgrade_rows(conn, interrupted: bool):
    """Run the step on cut-down tables holding rows, and report what they hold.

    TEMPORARY tables stand in front of the real ones on this connection only:
    CI's database user may not CREATE DATABASE.
    """
    migration = _migration()
    tables = [t.__tablename__ for t in (KnowledgeTest, KnowledgeTestAttempt)]
    try:
        for table in tables:
            conn.execute(text(f"CREATE TEMPORARY TABLE {table} (id VARCHAR(36))"))
            conn.execute(text(f"INSERT INTO {table} VALUES ('a')"))
        if interrupted:
            # An earlier run stopped right after its first statement.
            conn.execute(
                text(
                    "ALTER TABLE knowledge_tests"
                    " ADD COLUMN leave_limit INTEGER DEFAULT 3"
                )
            )
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            conn.execute(text("INSERT INTO knowledge_tests (id) VALUES ('c')"))
            conn.execute(
                text("INSERT INTO knowledge_tests (id, leave_limit) VALUES ('b', 5)")
            )
            # Run again: a limit an officer set since is left alone.
            migration.upgrade()
            tests = conn.execute(
                text("SELECT id, leave_limit FROM knowledge_tests ORDER BY id")
            ).all()
            attempts = conn.execute(
                text(
                    "SELECT leave_limit, leaves, ended_by_leaving"
                    " FROM knowledge_test_attempts"
                )
            ).all()
            migration.downgrade()
            columns = [
                [r[0] for r in conn.execute(text(f"SHOW COLUMNS FROM {table}"))]
                for table in tables
            ]
    finally:
        for table in tables:
            conn.execute(text(f"DROP TEMPORARY TABLE IF EXISTS {table}"))
    return [tuple(r) for r in tests], [tuple(r) for r in attempts], columns


@pytest.mark.parametrize("interrupted", [False, True])
async def test_the_migration_gives_existing_tests_the_limit_and_attempts_none(
    db_session, interrupted
):
    # db_session is here for the schema it builds. The step gets a connection
    # of its own, because ALTER TABLE commits and would end that transaction.
    engine = create_engine(settings.SYNC_DATABASE_URL)
    try:
        with engine.connect() as conn:
            tests, attempts, columns = _upgrade_rows(conn, interrupted)
    finally:
        engine.dispose()
    assert tests == [("a", 3), ("b", 5), ("c", None)]
    assert attempts == [(None, None, 0)]
    assert columns == [["id"], ["id"]]
