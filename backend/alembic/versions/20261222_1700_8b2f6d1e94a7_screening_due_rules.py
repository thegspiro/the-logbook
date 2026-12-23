"""Medical screening: due rules, the Chief's longer gap, awaiting reminders

The owner's decisions of 2026-12-22 on when a physical is due.

* ``screening_requirements.due_basis``, ``due_month`` and ``due_day`` -- how a
  requirement's due date is worked out. ``due_basis`` is added NOT NULL with
  the default ``after_visit``, which is how every existing requirement works
  today, so no due date moves on upgrade.
* ``screening_records.long_gap_approved_at`` and ``long_gap_approved_by`` --
  the Chief allowed the first annual to fall more than 13 months after the
  entry screening. Nullable; nothing is allowed on existing rows, and none
  needs it while every requirement counts from the visit.
* ``screening_awaiting_reminder_sends`` -- which visits still without the
  doctor's answer each coordinator was reminded of. A new table.
* ``medical_screening.approve_gap`` for the seeded Chief position. **Direction:
  adding, gated on the grant's own absence** (docs/rules/migrations.md): the
  permission did not exist before this revision, so its absence is no
  department's choice. Only ``is_system`` rows are touched.

Each step is skipped when its table is missing (pitfall #26) or already has
the change, so it is safe to run twice.

The downgrade drops the columns and the table and takes the grant back off the
same rows. Due dates set on requirements and the Chief's approvals are lost;
the previous release counts every requirement from the last visit.

Revision ID: 8b2f6d1e94a7
Revises: 5d1a7c93e0b4
Create Date: 2026-12-22 17:00:00.000000
"""

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "8b2f6d1e94a7"
down_revision: Union[str, Sequence[str], None] = "5d1a7c93e0b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_REQUIREMENTS = "screening_requirements"
_RECORDS = "screening_records"
_SENDS = "screening_awaiting_reminder_sends"
_APPROVER_FK = "fk_screening_records_long_gap_approved_by"
_PERMISSION = "medical_screening.approve_gap"
_SLUG = "fire_chief"

# The grant keyed by slug: the shape the snapshot tests of earlier grant
# migrations read to learn what this revision adds after them.
_GRANTS = {_SLUG: (_PERMISSION,)}


def _inspector():
    return sa.inspect(op.get_bind())


def _columns(table: str) -> set:
    return {column["name"] for column in _inspector().get_columns(table)}


def _add_missing(table: str, columns: Sequence[sa.Column]) -> None:
    present = _columns(table)
    for column in columns:
        if column.name not in present:
            op.add_column(table, column)


def _drop_present(table: str, names: Sequence[str]) -> None:
    present = _columns(table)
    for name in names:
        if name in present:
            op.drop_column(table, name)


def _approver_fks() -> list:
    return [
        fk["name"]
        for fk in _inspector().get_foreign_keys(_RECORDS)
        if fk["constrained_columns"] == ["long_gap_approved_by"] and fk["name"]
    ]


def _load_permissions(raw) -> list:
    """Normalize JSON values returned by different database drivers."""
    if isinstance(raw, str):
        raw = json.loads(raw or "[]")
    return list(raw or [])


def _rewrite_chief(mutate) -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT id, permissions FROM positions "
            "WHERE slug = :slug AND is_system = :is_system"
        ),
        {"slug": _SLUG, "is_system": True},
    ).fetchall()
    for row in rows:
        before = _load_permissions(row.permissions)
        after = mutate(before)
        if after != before:
            bind.execute(
                sa.text(
                    "UPDATE positions SET permissions = :permissions WHERE id = :id"
                ),
                {"permissions": json.dumps(after), "id": row.id},
            )


def _add(permissions: list) -> list:
    return permissions if _PERMISSION in permissions else [*permissions, _PERMISSION]


def _remove(permissions: list) -> list:
    return [p for p in permissions if p != _PERMISSION]


def upgrade() -> None:
    tables = set(_inspector().get_table_names())
    if _REQUIREMENTS in tables:
        _add_missing(
            _REQUIREMENTS,
            [
                sa.Column(
                    "due_basis",
                    sa.Enum(
                        "after_visit",
                        "calendar",
                        "birth_month",
                        name="screening_due_basis_enum",
                    ),
                    nullable=False,
                    server_default="after_visit",
                ),
                sa.Column("due_month", sa.Integer(), nullable=True),
                sa.Column("due_day", sa.Integer(), nullable=True),
            ],
        )
    if _RECORDS in tables:
        _add_missing(
            _RECORDS,
            [
                sa.Column(
                    "long_gap_approved_at", sa.DateTime(timezone=True), nullable=True
                ),
                sa.Column("long_gap_approved_by", sa.String(36), nullable=True),
            ],
        )
        if not _approver_fks():
            op.create_foreign_key(
                _APPROVER_FK,
                _RECORDS,
                "users",
                ["long_gap_approved_by"],
                ["id"],
                ondelete="SET NULL",
            )
        if _SENDS not in tables:
            op.create_table(
                _SENDS,
                sa.Column("id", sa.String(36), primary_key=True),
                sa.Column(
                    "organization_id",
                    sa.String(36),
                    sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column(
                    "screening_record_id",
                    sa.String(36),
                    sa.ForeignKey(f"{_RECORDS}.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column(
                    "recipient_id",
                    sa.String(36),
                    sa.ForeignKey("users.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column("waited_days", sa.Integer(), nullable=False),
                sa.Column(
                    "sent_at",
                    sa.DateTime(timezone=True),
                    server_default=sa.func.now(),
                    nullable=True,
                ),
                sa.UniqueConstraint(
                    "screening_record_id",
                    "recipient_id",
                    "waited_days",
                    name="uq_screening_awaiting_reminder",
                ),
            )
            op.create_index(
                "idx_screening_awaiting_reminder_org", _SENDS, ["organization_id"]
            )
    if "positions" in tables:
        _rewrite_chief(_add)


def downgrade() -> None:
    tables = set(_inspector().get_table_names())
    if "positions" in tables:
        _rewrite_chief(_remove)
    op.execute(sa.text(f"DROP TABLE IF EXISTS {_SENDS}"))
    if _RECORDS in tables:
        for name in _approver_fks():
            op.drop_constraint(name, _RECORDS, type_="foreignkey")
        _drop_present(_RECORDS, ("long_gap_approved_by", "long_gap_approved_at"))
    if _REQUIREMENTS in tables:
        _drop_present(_REQUIREMENTS, ("due_day", "due_month", "due_basis"))
