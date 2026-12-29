"""The public website's migrations, run in order, build exactly the models.

Each revision is frozen, so its own test can only say that what it adds is
*among* the model's columns. This file is where the chain as a whole is held
to the models: every revision in ``CHAIN`` is run in order on uniquely
prefixed scratch tables in the real database, with rows already there before
each later step (CI migrates an empty database; an installation does not,
pitfall #35).

A new revision that touches these tables is added to ``CHAIN``. Nothing else
in this file names a column, so it does not need loosening when one is added.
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
from app.models.public_site import PublicSitePhoto, PublicSitePost, PublicSiteSettings
from app.services.public_site_service import SWITCHES

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"

#: Every revision that creates or alters the public website's tables, oldest
#: first.
CHAIN = (
    "7c3a91e5b2d4",
    "b8e4d2a6c1f3",
    "d2f6a8c4e1b7",
    "e7b3c9d1a5f2",
    "f4a8c2e6b9d1",
    "a3d7e1c5f9b2",
    "b6d2f8a4c1e9",
    "c5e1a7d3b9f4",
)

#: The module constants that name a table, and the scratch name each gets.
_TABLE_CONSTANTS = ("ORGANIZATIONS", "USERS", "FORMS", "SETTINGS", "POSTS", "PHOTOS")


def _load(revision: str):
    path = next(_VERSIONS.glob(f"*_{revision}_*.py"))
    spec = importlib.util.spec_from_file_location(f"_chain_{revision}", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATIONS = [_load(revision) for revision in CHAIN]


@pytest.mark.unit
class TestTheChainIsWhole:
    def test_each_revision_follows_the_one_before_it_or_a_later_main(self):
        assert [m.revision for m in MIGRATIONS] == list(CHAIN)

    def test_no_other_revision_touches_these_tables(self):
        """A revision that alters these tables and is missing from CHAIN
        would leave this file checking a schema no installation has."""
        tables = (
            PublicSiteSettings.__tablename__,
            PublicSitePost.__tablename__,
            PublicSitePhoto.__tablename__,
        )
        touching = {
            path.name.split("_")[2]
            for path in _VERSIONS.glob("*.py")
            if any(f'"{table}"' in path.read_text() for table in tables)
        }
        assert touching == set(CHAIN)

    def test_the_switches_the_chain_adds_are_the_models(self):
        added = set()
        for migration in MIGRATIONS:
            added.update(getattr(migration, "SWITCHES", ()))
            if hasattr(migration, "SWITCH"):
                added.add(migration.SWITCH)
        assert added == set(SWITCHES)


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    names = {}
    for migration in MIGRATIONS:
        for constant in _TABLE_CONSTANTS:
            if hasattr(migration, constant):
                names.setdefault(constant, prefix + getattr(migration, constant))
                monkeypatch.setattr(migration, constant, names[constant])
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for constant in ("ORGANIZATIONS", "USERS", "FORMS"):
            conn.exec_driver_sql(
                f"CREATE TABLE {names[constant]} "
                "(id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(f"INSERT INTO {names['ORGANIZATIONS']} VALUES ('org1')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, **{k.lower(): v for k, v in names.items()})
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for table in names.values():
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine, table) -> set[str]:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def _has(engine, table) -> bool:
    with engine.connect() as conn:
        return sa.inspect(conn).has_table(table)


def _upgrade_with_a_row_present(scratch) -> None:
    """Run the chain, with a settings row written straight after the table is
    created so every later revision meets a table that is not empty."""
    _run(scratch.engine, MIGRATIONS[0].upgrade)
    with scratch.engine.connect() as conn:
        conn.exec_driver_sql(
            f"INSERT INTO {scratch.settings} (id, organization_id, enabled, tagline) "
            "VALUES ('s1', 'org1', 1, 'Since 1925')"
        )
        conn.commit()
    for migration in MIGRATIONS[1:]:
        _run(scratch.engine, migration.upgrade)


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_the_chain_builds_exactly_the_models_columns(self, scratch):
        _upgrade_with_a_row_present(scratch)
        assert _columns(scratch.engine, scratch.settings) == {
            c.name for c in PublicSiteSettings.__table__.columns
        }
        assert _columns(scratch.engine, scratch.posts) == {
            c.name for c in PublicSitePost.__table__.columns
        }
        assert _columns(scratch.engine, scratch.photos) == {
            c.name for c in PublicSitePhoto.__table__.columns
        }

    def test_a_website_from_before_its_colors_has_chosen_none(self, scratch):
        _upgrade_with_a_row_present(scratch)
        colors = MIGRATIONS[CHAIN.index("b6d2f8a4c1e9")]
        names = ", ".join(name for name, _ in colors.COLUMNS)
        with scratch.engine.connect() as conn:
            row = conn.exec_driver_sql(f"SELECT {names} FROM {scratch.settings}").one()
        assert set(row) == {None}

    def test_contact_text_comes_and_goes_once_and_a_row_there_has_none(self, scratch):
        _upgrade_with_a_row_present(scratch)
        migration = MIGRATIONS[CHAIN.index("c5e1a7d3b9f4")]
        _run(scratch.engine, migration.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(f"SELECT contact_text FROM {scratch.settings}")
            assert [tuple(row) for row in rows] == [(None,)]
        for _ in range(2):
            _run(scratch.engine, migration.downgrade)
            assert "contact_text" not in _columns(scratch.engine, scratch.settings)
        _run(scratch.engine, migration.upgrade)
        assert "contact_text" in _columns(scratch.engine, scratch.settings)

    def test_one_photo_a_place_and_one_a_post_that_goes_with_it(self, scratch):
        _upgrade_with_a_row_present(scratch)
        insert = (
            f"INSERT INTO {scratch.photos} (id, organization_id, slot, post_id, "
            "alt_text, width, height, small_width, digest, data, small_data) "
            "VALUES ('{}', 'org1', {}, {}, 'a', 1, 1, 1, 'd', 'x', 'x')"
        )
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(
                f"INSERT INTO {scratch.posts} (id, organization_id, title, slug, body) "
                "VALUES ('p1', 'org1', 't', 't', 'b'), ('p2', 'org1', 'u', 'u', 'b')"
            )
            for photo, slot, post in (
                ("1", "'main'", "NULL"),
                ("2", "NULL", "'p1'"),
                ("3", "NULL", "'p2'"),
            ):
                conn.exec_driver_sql(insert.format(photo, slot, post))
            for slot, post in (("'main'", "NULL"), ("NULL", "'p1'")):
                with pytest.raises(sa.exc.IntegrityError):
                    conn.exec_driver_sql(insert.format("4", slot, post))
            conn.exec_driver_sql(f"DELETE FROM {scratch.posts} WHERE id = 'p1'")
            left = conn.exec_driver_sql(f"SELECT id FROM {scratch.photos}").scalars()
            assert set(left) == {"1", "3"}
            conn.commit()

    def test_the_row_that_was_there_keeps_its_values_and_every_new_switch_is_off(
        self, scratch
    ):
        _upgrade_with_a_row_present(scratch)
        later = [name for name in SWITCHES if name not in MIGRATIONS[0].SWITCHES]
        with scratch.engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT enabled, tagline, {', '.join(later)} FROM {scratch.settings}"
            ).one()
        assert tuple(row) == (1, "Since 1925", *([0] * len(later)))

    def test_the_whole_chain_runs_twice_and_back_down(self, scratch):
        _upgrade_with_a_row_present(scratch)
        for migration in MIGRATIONS:
            _run(scratch.engine, migration.upgrade)
        for migration in reversed(MIGRATIONS):
            _run(scratch.engine, migration.downgrade)
            _run(scratch.engine, migration.downgrade)
        assert not _has(scratch.engine, scratch.settings)
        assert not _has(scratch.engine, scratch.posts)
        assert not _has(scratch.engine, scratch.photos)
