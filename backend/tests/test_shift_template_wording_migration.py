"""``9d800ce9510b``: unedited shift email templates take the wording variables.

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
* the frozen copy of the new default is what the service ships today, and
  reads as the previous default once a duty shift's wording is filled in.
"""

import importlib.util
import re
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
from app.services.shift_wording import DUTY

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_9d800ce9510b_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_shift_wording", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

_SERVICE_DEFAULTS = {
    "shift_assignment": "SHIFT_ASSIGNMENT",
    "shift_decline": "SHIFT_DECLINE",
    "shift_reminder": "SHIFT_REMINDER",
    "post_shift_validation": "POST_SHIFT_VALIDATION",
}


def _fill(text: str) -> str:
    """The text as a duty shift renders it, with layout whitespace collapsed."""
    context = DUTY.template_context()
    filled = re.sub(
        r"\{\{\s*(\w+)\s*\}\}",
        lambda match: str(context.get(match.group(1), match.group(0))),
        text,
    )
    return re.sub(r"\s+", " ", filled).strip()


@pytest.mark.unit
class TestTheFrozenCopies:
    def test_the_table_is_the_models(self):
        assert MIGRATION.TEMPLATES == EmailTemplate.__tablename__
        assert set(MIGRATION.COLUMNS) <= set(EmailTemplate.__table__.columns.keys())

    @pytest.mark.parametrize("template_type", sorted(_SERVICE_DEFAULTS))
    def test_the_new_default_is_what_the_service_ships(self, template_type):
        name = _SERVICE_DEFAULTS[template_type]
        frozen = MIGRATION.CURRENT[template_type]
        assert frozen["subject"] == getattr(templates, f"DEFAULT_{name}_SUBJECT")
        assert frozen["html_body"] == getattr(templates, f"DEFAULT_{name}_HTML")
        assert frozen["text_body"] == getattr(templates, f"DEFAULT_{name}_TEXT")

    @pytest.mark.parametrize("template_type", sorted(_SERVICE_DEFAULTS))
    @pytest.mark.parametrize("column", ["subject", "html_body", "text_body"])
    def test_a_duty_shift_reads_as_it_did(self, template_type, column):
        before = MIGRATION.PREVIOUS[template_type][column]
        after = MIGRATION.CURRENT[template_type][column]
        assert _fill(after) == _fill(before)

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
        assignment = previous["shift_assignment"]
        _insert(
            conn,
            scratch.table,
            "edited-subject",
            "shift_assignment",
            {**assignment, "subject": "You're on the board: {{shift_date}}"},
        )
        _insert(
            conn,
            scratch.table,
            "edited-body",
            "shift_reminder",
            {
                **previous["shift_reminder"],
                "text_body": previous["shift_reminder"]["text_body"] + "\nBring water.",
            },
        )
        # Another type that happens to carry a shift template's text.
        _insert(conn, scratch.table, "other-type", "event_reminder", assignment)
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
