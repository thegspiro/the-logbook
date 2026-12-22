"""One email template per department and type

Revision ID: b3f19c7de204
Revises: 58196fa56cd7
Create Date: 2026-12-22 17:00:00

Two first visits to the Email Templates screen at once each stored a full set
of default templates, and nothing in the table refused the second. The
department then saw every template twice, and a send used whichever of the two
the database returned, so an edit to one could be ignored. This removes the
extra rows and adds a unique key so it cannot happen again.

**Custom templates are not touched.** ``custom`` is the one type a department
may have several of, so the key is on ``single_type``, a stored generated
column that is NULL for ``custom`` and the type for everything else; MySQL and
MariaDB treat NULLs as distinct.

**Existing rows are settled here (CLAUDE.md pitfall #35).** For each
department and type with more than one row:

- The row changed most recently is kept. An untouched copy is never newer than
  an edited one, so an edit always wins over the shipped wording. Ties, which
  are copies nobody edited, go to the older row and then the lower id.
- A row about to go whose wording or colours differ from the kept one's is
  first copied into ``email_template_backups``, attached to the kept template,
  where the editor's saved versions list shows it.
- Copy recipients (CC, BCC, CC positions) have no place in a backup, so each
  one the kept row leaves empty is filled from the row about to go.
- Attachments, earlier backups, scheduled emails, pipeline steps and approval
  steps pointing at a row about to go are pointed at the kept one.
- Then the extra row is deleted.

Idempotent: a second run finds no duplicates, and the column and key are added
only when absent.

**Downgrade** drops the key and the column. It does not bring the duplicate
rows back: the previous release runs correctly with one row per type, and the
wording that differed is still in ``email_template_backups``.
"""

import uuid
from collections import defaultdict
from typing import Any, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3f19c7de204"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TEMPLATES = "email_templates"
BACKUPS = "email_template_backups"
COLUMN = "single_type"
UNIQUE_KEY = "uq_email_templates_org_single_type"

# Inlined rather than imported from the model: a migration must keep doing
# what it did the day it ran, and the model's constant is free to change.
_SINGLE_TYPE = "CASE WHEN template_type = 'custom' THEN NULL ELSE template_type END"

_WORDING = (
    "subject",
    "html_body",
    "text_body",
    "css_styles",
    "footer_key",
    "header_accent",
    "status_chip",
    "layout",
)
_COPIES = ("default_cc", "default_bcc", "default_cc_position_ids")
_POINTERS = (
    ("email_attachments", "template_id"),
    (BACKUPS, "template_id"),
    ("scheduled_emails", "template_id"),
    ("membership_pipeline_steps", "email_template_id"),
    ("approval_chain_steps", "email_template_id"),
)

_templates = sa.table(
    TEMPLATES,
    sa.column("id", sa.String),
    sa.column("organization_id", sa.String),
    sa.column("template_type", sa.String),
    sa.column("name", sa.String),
    *(sa.column(name, sa.Text) for name in _WORDING),
    # none_as_null: an emptied list is stored as SQL NULL, not JSON 'null'.
    *(sa.column(name, sa.JSON(none_as_null=True)) for name in _COPIES),
    sa.column("created_at", sa.DateTime),
    sa.column("updated_at", sa.DateTime),
)
_backups = sa.table(
    BACKUPS,
    *(
        sa.column(name, sa.String)
        for name in ("id", "template_id", "organization_id", "template_type", "name")
    ),
    *(sa.column(name, sa.Text) for name in _WORDING),
    sa.column("reason", sa.String),
)


def _duplicates(bind: sa.Connection) -> list[list[Any]]:
    """The rows of each department and type stored more than once, the one to
    keep first."""
    repeated = (
        sa.select(_templates.c.organization_id, _templates.c.template_type)
        .where(_templates.c.template_type != "custom")
        .group_by(_templates.c.organization_id, _templates.c.template_type)
        .having(sa.func.count() > 1)
        .subquery()
    )
    rows = bind.execute(
        sa.select(_templates)
        .join(
            repeated,
            sa.and_(
                repeated.c.organization_id == _templates.c.organization_id,
                repeated.c.template_type == _templates.c.template_type,
            ),
        )
        .order_by(
            _templates.c.updated_at.desc(), _templates.c.created_at, _templates.c.id
        )
    ).all()
    groups: dict[tuple[str, str], list[Any]] = defaultdict(list)
    for row in rows:
        groups[(row.organization_id, row.template_type)].append(row)
    return list(groups.values())


def _merge(bind: sa.Connection, tables: set[str], kept: Any, extra: Any) -> None:
    if BACKUPS in tables and any(
        (getattr(kept, name) or "") != (getattr(extra, name) or "") for name in _WORDING
    ):
        bind.execute(
            _backups.insert().values(
                id=str(uuid.uuid4()),
                template_id=kept.id,
                organization_id=extra.organization_id,
                template_type=extra.template_type,
                name=extra.name,
                reason=revision,
                **{name: getattr(extra, name) for name in _WORDING},
            )
        )
    for table, column in _POINTERS:
        if table in tables:
            pointer = sa.table(table, sa.column(column, sa.String))
            bind.execute(
                pointer.update()
                .where(pointer.c[column] == extra.id)
                .values({column: kept.id})
            )
    bind.execute(_templates.delete().where(_templates.c.id == extra.id))


def _settle_duplicates(bind: sa.Connection, tables: set[str]) -> None:
    for kept, *extras in _duplicates(bind):
        filled = {}
        for name in _COPIES:
            value = getattr(kept, name) or next(
                (getattr(row, name) for row in extras if getattr(row, name)), None
            )
            if value and not getattr(kept, name):
                filled[name] = value
        if filled:
            bind.execute(
                _templates.update().where(_templates.c.id == kept.id).values(**filled)
            )
        for extra in extras:
            _merge(bind, tables, kept, extra)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    if TEMPLATES not in tables:
        # create_all builds it from the model, with the column and the key.
        return
    _settle_duplicates(bind, tables)
    if COLUMN not in {c["name"] for c in inspector.get_columns(TEMPLATES)}:
        op.add_column(
            TEMPLATES,
            sa.Column(COLUMN, sa.String(64), sa.Computed(_SINGLE_TYPE, persisted=True)),
        )
    if UNIQUE_KEY not in {i["name"] for i in inspector.get_indexes(TEMPLATES)}:
        op.create_unique_constraint(UNIQUE_KEY, TEMPLATES, ["organization_id", COLUMN])


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if TEMPLATES not in inspector.get_table_names():
        return
    if UNIQUE_KEY in {i["name"] for i in inspector.get_indexes(TEMPLATES)}:
        op.drop_constraint(UNIQUE_KEY, TEMPLATES, type_="unique")
    if COLUMN in {c["name"] for c in inspector.get_columns(TEMPLATES)}:
        op.drop_column(TEMPLATES, COLUMN)
