"""``d2f6a8c4e1b7`` adds the public website's news posts.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables.
Pinned for this revision alone (the chain as a whole is in
``test_public_site_migration_chain.py``):

* a post written with only what is required is a draft with no publish date;
* two posts of one department cannot share an address, and two departments
  can each have a post at the same one;
* deleting the department takes its posts; deleting the author keeps the post;
* the step is skipped where it is already done, and the switch is not added
  where the settings table does not exist.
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
from app.models.public_site import PublicSitePost, PublicSitePostStatus

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_d2f6a8c4e1b7_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_public_site_news", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = ("ORGANIZATIONS", "USERS", "SETTINGS", "POSTS")


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_name(self):
        assert MIGRATION.POSTS == PublicSitePost.__tablename__

    def test_the_default_status_is_a_frozen_copy_of_the_models(self):
        assert MIGRATION._DEFAULT_STATUS == PublicSitePostStatus.DRAFT.value


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (MIGRATION.ORGANIZATIONS, MIGRATION.USERS):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.ORGANIZATIONS} VALUES ('org1'), ('org2')"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.USERS} VALUES ('user1')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _execute(engine, *statements) -> None:
    with engine.connect() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)
        conn.commit()


def _post(m, post_id, org, slug, extra_columns="", extra_values="") -> str:
    return (
        f"INSERT INTO {m.POSTS} (id, organization_id, title, slug, body"
        f"{extra_columns}) VALUES ('{post_id}', '{org}', 'T', '{slug}', 'B'"
        f"{extra_values})"
    )


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_runs_without_the_settings_table_and_reruns(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            inspector = sa.inspect(conn)
            assert inspector.has_table(m.POSTS)
            assert not inspector.has_table(m.SETTINGS)
        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        with scratch.engine.connect() as conn:
            assert not sa.inspect(conn).has_table(m.POSTS)

    def test_a_bare_post_is_a_draft_with_no_publish_date(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(scratch.engine, _post(m, "p1", "org1", "open-house"))
        with scratch.engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT status, published_at, created_by FROM {m.POSTS}"
            ).one()
        assert tuple(row) == ("draft", None, None)

    def test_an_address_is_one_posts_within_a_department(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _post(m, "p1", "org1", "open-house"),
            _post(m, "p2", "org2", "open-house"),
        )
        with pytest.raises(sa.exc.IntegrityError):
            _execute(scratch.engine, _post(m, "p3", "org1", "open-house"))

    def test_deleting_the_department_takes_its_posts(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _post(m, "p1", "org1", "one"),
            _post(m, "p2", "org2", "two"),
            f"DELETE FROM {m.ORGANIZATIONS} WHERE id = 'org1'",
        )
        with scratch.engine.connect() as conn:
            assert conn.exec_driver_sql(f"SELECT id FROM {m.POSTS}").all() == [("p2",)]

    def test_deleting_the_author_keeps_the_post(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            _post(
                m, "p1", "org1", "one", ", created_by, updated_by", ", 'user1', 'user1'"
            ),
            f"DELETE FROM {m.USERS} WHERE id = 'user1'",
        )
        with scratch.engine.connect() as conn:
            assert conn.exec_driver_sql(
                f"SELECT id, created_by, updated_by FROM {m.POSTS}"
            ).all() == [("p1", None, None)]
