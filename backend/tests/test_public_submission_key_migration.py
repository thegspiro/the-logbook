"""The migration that adds the public submission key, run against tables that
already hold rows.

CI migrates an empty database, so this is where the new unique constraint
meets data (pitfall #35). The migration's own ``upgrade``/``downgrade`` run
through a real Alembic context against two scratch tables shaped like the old
``form_submissions`` and ``event_requests`` — several rows per form and per
organization, every one without a key — rather than against the real tables
other tests share.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings

pytestmark = pytest.mark.integration

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_MATCHES = sorted(_VERSIONS.glob("*_public_submission_keys.py"))
assert len(_MATCHES) == 1, f"expected exactly one migration, found {_MATCHES}"

SUBMISSIONS = "zz_key_form_submissions"
REQUESTS = "zz_key_event_requests"
SUBMISSIONS_UQ = "uq_zz_key_form_submissions_submission_key"
REQUESTS_UQ = "uq_zz_key_event_requests_submission_key"


def _module():
    spec = importlib.util.spec_from_file_location("public_keys", _MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._TARGETS = (
        (SUBMISSIONS, SUBMISSIONS_UQ, ["form_id", "submission_key"]),
        (REQUESTS, REQUESTS_UQ, ["organization_id", "submission_key"]),
    )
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
    sa.Table(
        SUBMISSIONS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("form_id", sa.String(36), nullable=False),
    )
    sa.Table(
        REQUESTS,
        metadata,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("organization_id", sa.String(36), nullable=False),
    )
    metadata.drop_all(engine)
    metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(
            sa.text(f"INSERT INTO {SUBMISSIONS} (id, form_id) VALUES (:id, :f)"),
            [{"id": f"s{i}", "f": "form-1"} for i in range(3)],
        )
        conn.execute(
            sa.text(f"INSERT INTO {REQUESTS} (id, organization_id) VALUES (:id, :o)"),
            [{"id": f"r{i}", "o": "org-1"} for i in range(3)],
        )
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(sa.text(f"DROP TABLE IF EXISTS {SUBMISSIONS}"))
            conn.execute(sa.text(f"DROP TABLE IF EXISTS {REQUESTS}"))
        engine.dispose()


def _columns(engine, table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


def _insert_keyed(engine, table: str, parent: str, row_id: str, key: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {table} (id, {parent}, submission_key) "
                "VALUES (:id, :p, :k)"
            ),
            {
                "id": row_id,
                "p": "form-1" if table == SUBMISSIONS else "org-1",
                "k": key,
            },
        )


class TestUpgradeWithRows:
    def test_existing_rows_keep_a_null_key_and_the_constraint_holds(self, engine):
        _run(engine, "upgrade")

        for table in (SUBMISSIONS, REQUESTS):
            assert "submission_key" in _columns(engine, table)
            with engine.connect() as conn:
                keys = conn.execute(
                    sa.text(f"SELECT submission_key FROM {table}")
                ).scalars()
                assert list(keys) == [None, None, None]

    def test_a_repeated_key_is_refused_and_a_new_one_accepted(self, engine):
        _run(engine, "upgrade")

        for table, parent in ((SUBMISSIONS, "form_id"), (REQUESTS, "organization_id")):
            _insert_keyed(engine, table, parent, "k1", "a" * 32)
            _insert_keyed(engine, table, parent, "k2", "b" * 32)
            with pytest.raises(sa.exc.IntegrityError):
                _insert_keyed(engine, table, parent, "k3", "a" * 32)

    def test_running_it_twice_changes_nothing(self, engine):
        _run(engine, "upgrade")
        _run(engine, "upgrade")

        assert "submission_key" in _columns(engine, SUBMISSIONS)

    def test_a_missing_table_is_skipped(self, engine):
        module = _module()
        module._TARGETS = (("zz_key_never_created", "uq_x", ["id"]),)
        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                module.upgrade()
                module.downgrade()


class TestDowngrade:
    def test_it_removes_the_key_and_keeps_the_rows(self, engine):
        _run(engine, "upgrade")
        _run(engine, "downgrade")

        for table in (SUBMISSIONS, REQUESTS):
            assert "submission_key" not in _columns(engine, table)
            with engine.connect() as conn:
                count = conn.execute(sa.text(f"SELECT COUNT(*) FROM {table}")).scalar()
            assert count == 3
