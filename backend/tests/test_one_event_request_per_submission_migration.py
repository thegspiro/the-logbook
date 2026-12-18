"""The migration that allows one event request per form submission, run
against a table that already holds duplicates.

CI migrates an empty database, so this is where the new unique key meets data
(pitfall #35). The migration's own ``upgrade``/``downgrade`` run through a real
Alembic context against a scratch table shaped like ``event_requests`` —
several requests sharing a submission, some with none — rather than against
the real table other tests share.
"""

import importlib.util
from datetime import datetime, timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_one_event_request_per_form_submission.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

SUBMISSIONS = "zz_once_form_submissions"
REQUESTS = "zz_once_event_requests"
CONSTRAINT = "uq_zz_once_event_requests_form_submission_id"
FK_INDEX = "fk_zz_once_event_requests_form_submission_id"

# A fixed instant: only the order of created_at matters here.
_T0 = datetime(2026, 1, 1, 12, 0, 0)


def _module():
    spec = importlib.util.spec_from_file_location("one_request", _MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.TABLE = REQUESTS
    module.CONSTRAINT = CONSTRAINT
    module.FK_INDEX = FK_INDEX
    return module


def _run(engine, direction: str) -> None:
    module = _module()
    with engine.connect() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            getattr(module, direction)()
        conn.commit()


@pytest.fixture
def engine():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    metadata = sa.MetaData()
    sa.Table(SUBMISSIONS, metadata, sa.Column("id", sa.String(36), primary_key=True))
    # Like the real table: form_submission_id carries a foreign key and no
    # index of its own, so MySQL and MariaDB back the key with an implicit
    # index — the one they drop once the unique key covers the column.
    sa.Table(
        REQUESTS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "form_submission_id",
            sa.String(36),
            sa.ForeignKey(f"{SUBMISSIONS}.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=True),
    )
    metadata.drop_all(engine)
    metadata.create_all(engine)
    rows = [
        # s1: three requests; r1a is the earliest and keeps the link.
        ("r1b", "s1", _T0 + timedelta(minutes=1)),
        ("r1a", "s1", _T0),
        ("r1c", "s1", _T0 + timedelta(minutes=2)),
        # s2: the same instant twice; the lower id keeps the link.
        ("r2b", "s2", _T0),
        ("r2a", "s2", _T0),
        # s3: one request, nothing to settle.
        ("r3", "s3", _T0),
        # Requests made in the app carry no submission.
        ("n1", None, _T0),
        ("n2", None, _T0),
    ]
    with engine.begin() as conn:
        conn.execute(
            sa.text(f"INSERT INTO {SUBMISSIONS} (id) VALUES (:id)"),
            [{"id": s} for s in ("s1", "s2", "s3", "s4")],
        )
        conn.execute(
            sa.text(
                f"INSERT INTO {REQUESTS} (id, form_submission_id, created_at) "
                "VALUES (:id, :s, :t)"
            ),
            [{"id": r, "s": s, "t": t} for r, s, t in rows],
        )
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE IF EXISTS {REQUESTS}"))
            conn.execute(sa.text(f"DROP TABLE IF EXISTS {SUBMISSIONS}"))
        engine.dispose()


def _links(engine) -> dict[str, str | None]:
    with engine.connect() as conn:
        rows = conn.execute(sa.text(f"SELECT id, form_submission_id FROM {REQUESTS}"))
        return {row_id: submission for row_id, submission in rows}


def _insert(engine, row_id: str, submission: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {REQUESTS} (id, form_submission_id) VALUES (:id, :s)"
            ),
            {"id": row_id, "s": submission},
        )


class TestUpgradeWithRows:
    def test_the_earliest_request_keeps_the_link_and_none_is_deleted(self, engine):
        _run(engine, "upgrade")

        assert _links(engine) == {
            "r1a": "s1",
            "r1b": None,
            "r1c": None,
            "r2a": "s2",
            "r2b": None,
            "r3": "s3",
            "n1": None,
            "n2": None,
        }

    def test_a_second_request_for_a_submission_is_refused(self, engine):
        _run(engine, "upgrade")

        _insert(engine, "r4a", "s4")
        with pytest.raises(sa.exc.IntegrityError):
            _insert(engine, "r4b", "s4")
        # Any number of requests may carry no submission.
        with engine.begin() as conn:
            conn.execute(sa.text(f"INSERT INTO {REQUESTS} (id) VALUES ('n3')"))

    def test_running_it_twice_changes_nothing(self, engine):
        _run(engine, "upgrade")
        before = _links(engine)
        _run(engine, "upgrade")

        assert _links(engine) == before

    def test_a_missing_table_is_skipped(self, engine):
        module = _module()
        module.TABLE = "zz_once_never_created"
        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                module.upgrade()
                module.downgrade()


class TestDowngrade:
    def test_it_drops_the_key_and_leaves_the_foreign_key_an_index(self, engine):
        _run(engine, "upgrade")
        _run(engine, "downgrade")

        indexes = sa.inspect(engine).get_indexes(REQUESTS)
        assert CONSTRAINT not in {i["name"] for i in indexes}
        assert [
            i["name"]
            for i in indexes
            if i["column_names"] == ["form_submission_id"] and not i.get("unique")
        ] == [FK_INDEX]
        # Two requests may share a submission again.
        _insert(engine, "r4a", "s4")
        _insert(engine, "r4b", "s4")

    def test_running_it_twice_changes_nothing(self, engine):
        _run(engine, "upgrade")
        _run(engine, "downgrade")
        _run(engine, "downgrade")

        assert len(_links(engine)) == 8
