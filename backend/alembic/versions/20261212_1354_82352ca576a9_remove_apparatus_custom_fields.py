"""Remove apparatus custom fields

Revision ID: 82352ca576a9
Revises: e14ad4643db8
Create Date: 2026-12-12 13:54:00.000000

Owner decision (2026-12-12): retire apparatus custom fields rather than
build them out. The definitions had API endpoints and no screen, and nothing
read an apparatus's ``custom_field_values`` or checked it against them
(KNOWN_LIMITATIONS AP2-15). The apparatus record already carries about
seventy fixed fields.

* Drops the ``apparatus_custom_fields`` table (its two indexes and foreign
  keys go with it).
* Drops the ``apparatus.custom_field_values`` JSON column.

Existing rows: any stored definitions and values are discarded. Nothing in
the application ever displayed them, and the owner has stated no department
runs The Logbook in production. Not reversible as data: the downgrade
rebuilds the table and the column empty (the column as NULL on every row),
in the shape the models last declared, and cannot restore what was dropped.

Every step is guarded on the table or column existing, so it is safe to run
twice and on a database where either is already gone.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "82352ca576a9"
down_revision: Union[str, None] = "e14ad4643db8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "apparatus_custom_fields"
APPARATUS = "apparatus"
VALUES = "custom_field_values"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _apparatus_columns() -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if APPARATUS not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(APPARATUS)}


def upgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {TABLE}")
    if VALUES in _apparatus_columns():
        op.drop_column(APPARATUS, VALUES)


def downgrade() -> None:
    tables = _tables()
    if APPARATUS in tables and VALUES not in _apparatus_columns():
        op.add_column(APPARATUS, sa.Column(VALUES, sa.JSON(), nullable=True))
    if TABLE in tables:
        return
    # Frozen copy of the shape ApparatusCustomField declared on 2026-12-12,
    # including 20260214_1700's SET NULL key on created_by.
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("field_key", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "field_type",
            sa.Enum(
                "text",
                "number",
                "decimal",
                "date",
                "datetime",
                "boolean",
                "select",
                "multi_select",
                "url",
                "email",
                name="customfieldtype",
            ),
            nullable=False,
            server_default="text",
        ),
        sa.Column("is_required", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("default_value", sa.Text(), nullable=True),
        sa.Column("placeholder", sa.String(200), nullable=True),
        sa.Column("options", sa.JSON(), nullable=True),
        sa.Column("min_value", sa.Numeric(20, 6), nullable=True),
        sa.Column("max_value", sa.Numeric(20, 6), nullable=True),
        sa.Column("min_length", sa.Integer(), nullable=True),
        sa.Column("max_length", sa.Integer(), nullable=True),
        sa.Column("regex_pattern", sa.String(500), nullable=True),
        sa.Column("applies_to_types", sa.JSON(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=True, server_default="0"),
        sa.Column("show_in_list", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("show_in_detail", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(36), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"),
            nullable=True,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name="fk_custom_fields_created_by",
            ondelete="SET NULL",
        ),
        mysql_charset="utf8mb4",
        mysql_collate="utf8mb4_unicode_ci",
    )
    op.create_index(
        "idx_apparatus_custom_fields_org_key",
        TABLE,
        ["organization_id", "field_key"],
        unique=True,
    )
    op.create_index(
        "idx_apparatus_custom_fields_org_active",
        TABLE,
        ["organization_id", "is_active"],
    )
