"""``b3f19c7de204`` settles doubled email templates, then forbids them.

Run with the awkward rows present (CLAUDE.md pitfall #35). CI's database user
may not create a database, so it runs on copies of the tables under a prefix;
the suite's real tables are never altered.
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.core.database import Base
from app.models.email_template import EmailTemplate

_PREFIX = "onetplmig_"
_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_COPIED = ("email_templates", "email_template_backups")
# Only the column naming a template matters here, so these are not full copies.
_POINTING = {
    "email_attachments": "template_id",
    "scheduled_emails": "template_id",
    "membership_pipeline_steps": "email_template_id",
    "approval_chain_steps": "email_template_id",
}


def _load():
    (path,) = _VERSIONS.glob("*_b3f19c7de204_*.py")
    spec = importlib.util.spec_from_file_location("_one_template_per_type", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, step) -> None:
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()


@pytest.fixture
def migration(_initialize_database):
    """The migration aimed at copies in the shape it finds before upgrading."""
    module = _load()
    module.TEMPLATES = _PREFIX + module.TEMPLATES
    module.BACKUPS = _PREFIX + module.BACKUPS
    module._templates.name = module.TEMPLATES
    module._backups.name = module.BACKUPS
    module._POINTERS = tuple((_PREFIX + t, c) for t, c in module._POINTERS)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)

    def drop() -> None:
        with engine.begin() as conn:
            for table in (*_COPIED, *_POINTING):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS {_PREFIX}{table}")

    drop()
    with engine.begin() as conn:
        for table in _COPIED:
            conn.exec_driver_sql(f"CREATE TABLE {_PREFIX}{table} LIKE {table}")
        for table, column in _POINTING.items():
            conn.exec_driver_sql(
                f"CREATE TABLE {_PREFIX}{table} "
                f"(id VARCHAR(36) PRIMARY KEY, {column} VARCHAR(36))"
            )
    _run(engine, module.downgrade)
    module.engine = engine
    yield module
    drop()
    engine.dispose()


def _template(migration, row_id, template_type, *, day=1, org="org-1", **values):
    row = {
        "id": row_id,
        "organization_id": org,
        "template_type": template_type,
        "name": f"{template_type} template",
        "subject": "Shipped subject",
        "html_body": "<p>Shipped</p>",
        "created_at": "2026-12-01 09:00:00",
        "updated_at": f"2026-12-{day:02d} 09:00:00",
        **values,
    }
    _insert(migration, "email_templates", row)


def _insert(migration, table, row) -> None:
    columns = ", ".join(row)
    params = ", ".join(f":{c}" for c in row)
    with migration.engine.begin() as conn:
        conn.execute(
            sa.text(f"INSERT INTO {_PREFIX}{table} ({columns}) VALUES ({params})"),
            row,
        )


def _rows(migration, table, columns="*") -> list:
    with migration.engine.connect() as conn:
        return conn.execute(
            sa.text(f"SELECT {columns} FROM {_PREFIX}{table} ORDER BY id")
        ).all()


def _kept(migration) -> list[str]:
    return [row.id for row in _rows(migration, "email_templates", "id")]


def _as_list(value):
    return json.loads(value) if isinstance(value, str) else value


@pytest.mark.unit
def test_the_key_and_its_column_are_the_ones_the_model_declares():
    module = _load()
    table = EmailTemplate.__table__
    column = table.c[module.COLUMN]
    assert str(column.computed.sqltext) == module._SINGLE_TYPE
    assert module.UNIQUE_KEY in {c.name for c in table.constraints}


@pytest.mark.unit
def test_every_column_that_refers_to_a_template_is_moved():
    referring = {
        (table.name, fk.parent.name)
        for table in Base.metadata.tables.values()
        for fk in table.foreign_keys
        if fk.column.table.name == "email_templates"
    }
    assert referring == set(_load()._POINTERS)


@pytest.mark.integration
class TestDoubledTemplates:
    def test_an_edited_copy_is_kept_over_an_untouched_one(self, migration):
        _template(migration, "a-untouched", "welcome")
        _template(migration, "b-edited", "welcome", day=5, subject="Ours")

        _run(migration.engine, migration.upgrade)

        assert _kept(migration) == ["b-edited"]
        (backup,) = _rows(migration, "email_template_backups")
        assert (backup.template_id, backup.subject) == ("b-edited", "Shipped subject")

    def test_when_both_were_edited_the_other_wording_is_saved(self, migration):
        _template(migration, "a", "welcome", day=9, subject="Newer")
        _template(
            migration, "b", "welcome", day=5, subject="Older", html_body="<p>Mine</p>"
        )

        _run(migration.engine, migration.upgrade)

        assert _kept(migration) == ["a"]
        (backup,) = _rows(migration, "email_template_backups")
        assert (backup.template_id, backup.organization_id) == ("a", "org-1")
        assert (backup.subject, backup.html_body) == ("Older", "<p>Mine</p>")
        assert backup.reason == migration.revision

    def test_identical_copies_leave_one_and_no_backup(self, migration):
        for row_id in ("c", "a", "b"):
            _template(migration, row_id, "welcome")

        _run(migration.engine, migration.upgrade)

        assert _kept(migration) == ["a"]
        assert _rows(migration, "email_template_backups") == []

    def test_copy_recipients_fill_only_what_the_kept_row_leaves_empty(self, migration):
        _template(
            migration, "a", "welcome", day=9, default_cc='["kept@x.org"]', subject="N"
        )
        _template(
            migration,
            "b",
            "welcome",
            day=5,
            default_cc='["gone@x.org"]',
            default_bcc='["archive@x.org"]',
        )

        _run(migration.engine, migration.upgrade)

        (row,) = _rows(migration, "email_templates")
        assert _as_list(row.default_cc) == ["kept@x.org"]
        assert _as_list(row.default_bcc) == ["archive@x.org"]
        assert row.default_cc_position_ids is None

    def test_everything_that_named_the_extra_row_names_the_kept_one(self, migration):
        _template(migration, "a", "welcome", day=9)
        _template(migration, "b", "welcome", day=5)
        for table, column in _POINTING.items():
            _insert(migration, table, {"id": "pointer", column: "b"})
        _insert(
            migration,
            "email_template_backups",
            {
                "id": "earlier",
                "template_id": "b",
                "organization_id": "org-1",
                "template_type": "welcome",
                "reason": "15c5bc7700aa",
            },
        )

        _run(migration.engine, migration.upgrade)

        for table, column in _POINTING.items():
            (row,) = _rows(migration, table, column)
            assert row[0] == "a", table
        (backup,) = _rows(migration, "email_template_backups")
        assert (backup.id, backup.template_id) == ("earlier", "a")

    def test_custom_templates_and_other_departments_are_left_alone(self, migration):
        _template(migration, "custom-1", "custom")
        _template(migration, "custom-2", "custom", day=5)
        _template(migration, "mine", "welcome")
        _template(migration, "theirs", "welcome", org="org-2")
        _template(migration, "reset", "password_reset")

        _run(migration.engine, migration.upgrade)

        assert _kept(migration) == ["custom-1", "custom-2", "mine", "reset", "theirs"]
        _template(migration, "custom-3", "custom")
        assert "custom-3" in _kept(migration)

    def test_a_second_template_of_a_type_is_then_refused(self, migration):
        _template(migration, "a", "welcome")
        _run(migration.engine, migration.upgrade)

        with pytest.raises(sa.exc.IntegrityError):
            _template(migration, "b", "welcome")

    def test_it_can_run_twice_and_be_undone(self, migration):
        _template(migration, "a", "welcome")
        _template(migration, "b", "welcome", day=5, subject="Ours")

        _run(migration.engine, migration.upgrade)
        _run(migration.engine, migration.upgrade)
        assert _kept(migration) == ["b"]
        assert len(_rows(migration, "email_template_backups")) == 1

        _run(migration.engine, migration.downgrade)
        _run(migration.engine, migration.downgrade)
        assert _kept(migration) == ["b"]
        _template(migration, "c", "welcome")
        assert _kept(migration) == ["b", "c"]
