"""``b8e4d2a6c1f3`` adds the public website's events, joining and address.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables, on top
of the revision that creates the table, with a settings row already there (CI
migrates an empty database; an installation does not, pitfall #35). Pinned:

* the row that was there keeps its values and reads the new pages as off;
* upgrade, downgrade, upgrade, and a re-run of either step changes nothing;
* after both revisions the columns are among the model's (the whole chain is
  held to the model exactly in ``test_public_site_migration_chain.py``);
* deleting a linked form clears the link and keeps the row;
* the step is skipped where the table does not exist, and adds no second
  foreign key where one is already there under another name.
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
from app.models.public_site import PublicSiteSettings
from app.services.public_site_service import FORM_LINKS, SWITCHES

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"


def _load(revision: str):
    path = next(_VERSIONS.glob(f"*_{revision}_*.py"))
    spec = importlib.util.spec_from_file_location(f"_migration_{revision}", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


CREATE = _load("7c3a91e5b2d4")
MIGRATION = _load("b8e4d2a6c1f3")


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_it_follows_the_revision_that_creates_the_table(self):
        assert MIGRATION.SETTINGS == CREATE.SETTINGS == PublicSiteSettings.__tablename__

    def test_the_two_revisions_switches_are_among_the_models(self):
        # A subset: both revisions are frozen and later ones add switches.
        # test_public_site_migration_chain.py holds the whole chain to the
        # model exactly.
        assert {*CREATE.SWITCHES, *MIGRATION.SWITCHES} <= set(SWITCHES)

    def test_the_form_links_are_the_models(self):
        assert MIGRATION.FORM_LINKS == FORM_LINKS


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    names = {
        "ORGANIZATIONS": f"{prefix}organizations",
        "USERS": f"{prefix}users",
        "SETTINGS": f"{prefix}public_site_settings",
        "FORMS": f"{prefix}forms",
    }
    for attr in ("ORGANIZATIONS", "USERS", "SETTINGS"):
        monkeypatch.setattr(CREATE, attr, names[attr])
    for attr in ("SETTINGS", "FORMS"):
        monkeypatch.setattr(MIGRATION, attr, names[attr])
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (names["ORGANIZATIONS"], names["USERS"], names["FORMS"]):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(f"INSERT INTO {names['ORGANIZATIONS']} VALUES ('org1')")
        conn.exec_driver_sql(f"INSERT INTO {names['FORMS']} VALUES ('form1')")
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


def _execute(engine, *statements) -> None:
    with engine.connect() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)
        conn.commit()


def _columns(engine, table) -> set[str]:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def _foreign_keys(engine, table) -> list[dict]:
    with engine.connect() as conn:
        return sa.inspect(conn).get_foreign_keys(table)


@pytest.fixture
def published(scratch):
    """The table as the first revision leaves it, with a website already on."""
    _run(scratch.engine, CREATE.upgrade)
    _execute(
        scratch.engine,
        f"INSERT INTO {scratch.settings} "
        "(id, organization_id, enabled, show_about, theme, tagline) "
        "VALUES ('s1', 'org1', 1, 1, 'heritage', 'Since 1925')",
    )
    return scratch


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_a_row_already_there_keeps_its_values_and_gains_pages_that_are_off(
        self, published
    ):
        _run(published.engine, MIGRATION.upgrade)
        with published.engine.connect() as conn:
            row = conn.exec_driver_sql(
                "SELECT enabled, show_about, theme, tagline, show_events, show_join, "
                "join_text, join_form_id, program_request_form_id, public_url "
                f"FROM {published.settings}"
            ).one()
        assert tuple(row) == (
            1,
            1,
            "heritage",
            "Since 1925",
            0,
            0,
            None,
            None,
            None,
            None,
        )

    def test_the_columns_are_then_among_the_models(self, published):
        _run(published.engine, MIGRATION.upgrade)
        assert _columns(published.engine, published.settings) <= {
            c.name for c in PublicSiteSettings.__table__.columns
        }

    def test_upgrade_downgrade_upgrade_and_reruns(self, published):
        before = _columns(published.engine, published.settings)
        _run(published.engine, MIGRATION.upgrade)
        _run(published.engine, MIGRATION.upgrade)
        added = _columns(published.engine, published.settings) - before
        assert added == {
            *MIGRATION.SWITCHES,
            *MIGRATION.FORM_LINKS,
            "join_text",
            "public_url",
        }
        _run(published.engine, MIGRATION.downgrade)
        _run(published.engine, MIGRATION.downgrade)
        assert _columns(published.engine, published.settings) == before
        _run(published.engine, MIGRATION.upgrade)
        assert _columns(published.engine, published.settings) == before | added
        links = [
            fk
            for fk in _foreign_keys(published.engine, published.settings)
            if fk["referred_table"] == published.forms
        ]
        assert sorted(fk["constrained_columns"][0] for fk in links) == sorted(
            MIGRATION.FORM_LINKS
        )

    def test_deleting_a_linked_form_clears_the_link_and_keeps_the_row(self, published):
        _run(published.engine, MIGRATION.upgrade)
        _execute(
            published.engine,
            f"UPDATE {published.settings} SET join_form_id = 'form1'",
            f"DELETE FROM {published.forms} WHERE id = 'form1'",
        )
        with published.engine.connect() as conn:
            assert conn.exec_driver_sql(
                f"SELECT join_form_id FROM {published.settings}"
            ).all() == [(None,)]

    def test_a_link_to_a_form_that_does_not_exist_is_refused(self, published):
        _run(published.engine, MIGRATION.upgrade)
        with pytest.raises(sa.exc.IntegrityError):
            _execute(
                published.engine,
                f"UPDATE {published.settings} SET join_form_id = 'nope'",
            )

    def test_skipped_where_the_table_does_not_exist(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        _run(scratch.engine, MIGRATION.downgrade)
        with scratch.engine.connect() as conn:
            assert not sa.inspect(conn).has_table(scratch.settings)

    def test_no_second_foreign_key_where_one_already_stands(self, published):
        """A table ``create_all`` built has the columns and their foreign keys
        already, under names this revision did not choose."""
        _execute(
            published.engine,
            f"ALTER TABLE {published.settings} "
            "ADD COLUMN join_form_id VARCHAR(36) NULL, "
            f"ADD CONSTRAINT {published.settings}_own FOREIGN KEY (join_form_id) "
            f"REFERENCES {published.forms} (id) ON DELETE SET NULL",
        )
        _run(published.engine, MIGRATION.upgrade)
        on_join = [
            fk
            for fk in _foreign_keys(published.engine, published.settings)
            if fk["constrained_columns"] == ["join_form_id"]
        ]
        assert len(on_join) == 1
