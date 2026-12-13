"""``f162a6a51a9c``: unedited store templates get the full plain-text bodies.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table,
seeded with rows before upgrading, because CI's empty database cannot show
what an existing department's rows do (CLAUDE.md pitfall #35). Pinned:

* a row whose text body is still the previous default gets the new one;
* a row whose text body a department edited is left alone;
* the subject and HTML body are never written;
* another template type's row is left alone;
* a second upgrade changes nothing, and the downgrade restores the rows;
* every step is skipped when the table is not there (pitfall #26);
* the frozen copy of the new text is what the service ships today.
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
from app.models.email_template import EmailTemplate
from app.services import email_templates_storefront as store_templates

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_f162a6a51a9c_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_store_plain_text", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

_SHIPPED = {defn["type"].value: defn for defn in store_templates.DEFAULT_TEMPLATE_DEFS}


@pytest.mark.unit
class TestTheFrozenCopies:
    def test_the_table_is_the_models(self):
        assert MIGRATION.TEMPLATES == EmailTemplate.__tablename__
        assert "text_body" in EmailTemplate.__table__.columns.keys()

    def test_every_store_notice_is_carried(self):
        assert set(MIGRATION.PREVIOUS) == set(MIGRATION.CURRENT) == set(_SHIPPED)

    @pytest.mark.parametrize("template_type", sorted(_SHIPPED))
    def test_the_new_text_is_what_the_service_ships(self, template_type):
        assert MIGRATION.CURRENT[template_type] == _SHIPPED[template_type]["text"]


@pytest.fixture
def scratch(monkeypatch):
    table = f"t{uuid.uuid4().hex[:6]}_{MIGRATION.TEMPLATES}"
    monkeypatch.setattr(MIGRATION, "TEMPLATES", table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        yield SimpleNamespace(engine=engine, table=table)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _insert(conn, table: str, row_id: str, template_type: str, text: str) -> None:
    conn.execute(
        sa.text(
            f"INSERT INTO `{table}` (id, template_type, subject, html_body, "
            "text_body) VALUES (:id, :type, :subject, :html, :text)"
        ),
        {
            "id": row_id,
            "type": template_type,
            "subject": "Subject left alone",
            "html": "<p>HTML left alone</p>",
            "text": text,
        },
    )


def _build(scratch) -> None:
    """The table as a department has it: some rows untouched, some edited."""
    previous = MIGRATION.PREVIOUS
    with scratch.engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE `{scratch.table}` (id VARCHAR(36) PRIMARY KEY, "
            "template_type VARCHAR(64) NOT NULL, subject TEXT, "
            "html_body MEDIUMTEXT, text_body MEDIUMTEXT) ENGINE=InnoDB"
        )
        for template_type in sorted(previous):
            _insert(
                conn,
                scratch.table,
                f"plain-{template_type}",
                template_type,
                previous[template_type],
            )
        reminder = previous["storefront_payment_reminder"]
        _insert(
            conn,
            scratch.table,
            "edited-text",
            "storefront_payment_reminder",
            reminder + "\nPay at drill.",
        )
        # Another type that happens to carry one of these texts.
        _insert(conn, scratch.table, "other-type", "event_reminder", reminder)
        conn.commit()


def _rows(scratch) -> dict:
    with scratch.engine.connect() as conn:
        result = conn.execute(
            sa.text(f"SELECT id, subject, html_body, text_body FROM `{scratch.table}`")
        )
        return {
            row.id: {
                "subject": row.subject,
                "html_body": row.html_body,
                "text_body": row.text_body,
            }
            for row in result
        }


@pytest.mark.integration
class TestExistingRows:
    def test_only_unedited_text_bodies_are_rewritten(self, scratch):
        _build(scratch)
        before = _rows(scratch)

        _run(scratch.engine, MIGRATION.upgrade)

        after = _rows(scratch)
        for template_type in sorted(MIGRATION.CURRENT):
            row = after[f"plain-{template_type}"]
            assert row["text_body"] == MIGRATION.CURRENT[template_type]
            assert row["subject"] == "Subject left alone"
            assert row["html_body"] == "<p>HTML left alone</p>"
        for untouched in ("edited-text", "other-type"):
            assert after[untouched] == before[untouched]

    def test_a_second_upgrade_changes_nothing(self, scratch):
        _build(scratch)
        _run(scratch.engine, MIGRATION.upgrade)
        once = _rows(scratch)

        _run(scratch.engine, MIGRATION.upgrade)

        assert _rows(scratch) == once

    def test_the_downgrade_restores_what_the_upgrade_rewrote(self, scratch):
        _build(scratch)
        before = _rows(scratch)
        _run(scratch.engine, MIGRATION.upgrade)

        _run(scratch.engine, MIGRATION.downgrade)

        assert _rows(scratch) == before

    def test_it_is_skipped_when_the_table_is_not_there(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        _run(scratch.engine, MIGRATION.downgrade)

        with scratch.engine.connect() as conn:
            assert scratch.table not in sa.inspect(conn).get_table_names()
