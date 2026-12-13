"""``c4e81a6f2d93``: unedited outreach email templates take their 2026-12-12
wording.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table,
seeded with rows before upgrading, because CI's empty database cannot show
what an existing department's rows do (CLAUDE.md pitfall #35). Pinned:

* a row still holding the previous default is rewritten to the new one;
* a row a department edited, in its subject or in either body, is left alone;
* another template type's row is left alone;
* a second upgrade changes nothing;
* the downgrade restores the previous default on the rows the upgrade
  rewrote, and leaves the edited rows alone;
* every step is skipped when the table is not there (pitfall #26);
* the frozen copy of the new default is what the service ships today.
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
from app.services import email_template_service as templates
from app.services import email_templates_outreach as outreach

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_c4e81a6f2d93_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_outreach_wording", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

_SERVICE_DEFAULTS = {
    "event_request_status": (
        templates.DEFAULT_EVENT_REQUEST_STATUS_SUBJECT,
        templates.DEFAULT_EVENT_REQUEST_STATUS_HTML,
        templates.DEFAULT_EVENT_REQUEST_STATUS_TEXT,
    ),
    "guest_headcount_reminder": (
        outreach.HEADCOUNT_REMINDER_SUBJECT,
        outreach.HEADCOUNT_REMINDER_HTML,
        outreach.HEADCOUNT_REMINDER_TEXT,
    ),
}


@pytest.mark.unit
class TestTheFrozenCopies:
    def test_the_table_is_the_models(self):
        assert MIGRATION.TEMPLATES == EmailTemplate.__tablename__
        assert set(MIGRATION.COLUMNS) <= set(EmailTemplate.__table__.columns.keys())

    @pytest.mark.parametrize("template_type", sorted(_SERVICE_DEFAULTS))
    def test_the_new_default_is_what_the_service_ships(self, template_type):
        subject, html, text = _SERVICE_DEFAULTS[template_type]
        frozen = MIGRATION.CURRENT[template_type]
        assert frozen["subject"] == subject
        assert frozen["html_body"] == html
        assert frozen["text_body"] == text

    def test_the_completed_thank_you_is_a_variable_where_the_old_line_was(self):
        before = MIGRATION.PREVIOUS["event_request_status"]
        after = MIGRATION.CURRENT["event_request_status"]
        for column in ("html_body", "text_body"):
            assert after[column] == before[column].replace(
                "Thank you for your request.", "{{closing}}"
            )

    def test_every_rewritten_type_has_both_copies(self):
        assert set(MIGRATION.PREVIOUS) == set(MIGRATION.CURRENT)
        assert set(MIGRATION.CURRENT) == set(_SERVICE_DEFAULTS)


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


def _insert(conn, table: str, row_id: str, template_type: str, texts: dict) -> None:
    conn.execute(
        sa.text(
            f"INSERT INTO `{table}` (id, template_type, subject, html_body, "
            "text_body) VALUES (:id, :type, :subject, :html, :text)"
        ),
        {
            "id": row_id,
            "type": template_type,
            "subject": texts["subject"],
            "html": texts["html_body"],
            "text": texts["text_body"],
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
        status = previous["event_request_status"]
        _insert(
            conn,
            scratch.table,
            "edited-subject",
            "event_request_status",
            {**status, "subject": "News about your request: {{status_label}}"},
        )
        _insert(
            conn,
            scratch.table,
            "edited-body",
            "guest_headcount_reminder",
            {
                **previous["guest_headcount_reminder"],
                "text_body": previous["guest_headcount_reminder"]["text_body"]
                + "\nThanks, the outreach team.",
            },
        )
        # Another type that happens to carry one of these templates' text.
        _insert(conn, scratch.table, "other-type", "event_reminder", status)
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
    def test_only_unedited_rows_are_rewritten(self, scratch):
        _build(scratch)
        before = _rows(scratch)

        _run(scratch.engine, MIGRATION.upgrade)

        after = _rows(scratch)
        for template_type in sorted(MIGRATION.CURRENT):
            assert after[f"plain-{template_type}"] == MIGRATION.CURRENT[template_type]
        for untouched in ("edited-subject", "edited-body", "other-type"):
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
